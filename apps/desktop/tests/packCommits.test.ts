// @vitest-environment node
import fs from "node:fs/promises";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { LibraryService } from "../src/main/services/library/service";
import { createTestLibrary } from "./testLibrary";

async function setup() {
  const { library, root, settings } = await createTestLibrary();
  const { id: packId, rootPath } = await library.createPack({ name: "Commit" });
  const file = path.join(root, "original.png");
  await fs.writeFile(file, "source");
  const { imported } = await library.importFiles(packId, [file, file, file]);
  const ids = imported.map((item) => item.id);
  const inputs = ids.map((stickerId, index) => ({
    stickerId,
    mode: "sticker" as const,
    stagedPath: path.join(root, index + ".webm"),
    sizeBytes: 3,
  }));
  for (const input of inputs) await fs.writeFile(input.stagedPath, "old");
  await library.recordConversionResults(packId, inputs);
  const reopen = () => new LibraryService(settings).getPack(packId);
  return {
    library,
    packId,
    ids,
    inputs,
    reopen,
    manifest: path.join(rootPath, "pack.json"),
  };
}

it("keeps the last valid backup through a failed save after recovery", async () => {
  const { library, packId, reopen, manifest } = await setup();
  await library.renamePack({ packId, name: "Second" });
  await fs.writeFile(manifest, "invalid");
  expect((await library.getPack(packId)).pack.name).toBe("Commit");
  vi.spyOn(fs, "writeFile").mockRejectedValueOnce(Error("disk full"));
  await expect(library.renamePack({ packId, name: "Third" })).rejects.toThrow(
    "disk full",
  );
  expect((await reopen()).pack.name).toBe("Commit");
});

it("preflights every rename and preserves originals on a name collision", async () => {
  const { library, packId, ids, reopen } = await setup();
  await library.renameSticker({
    packId,
    stickerId: ids[2]!,
    nextRelativePath: "batch-2.webm",
  });
  const before = await reopen();
  await expect(
    library.renameManyStickers({
      packId,
      stickerIds: ids.slice(0, 2),
      baseName: "batch",
    }),
  ).rejects.toThrow(/already/);
  expect(await reopen()).toEqual(before);
  await expect(
    fs.stat(path.join(before.pack.rootPath, "webm", "batch-1.webm")),
  ).rejects.toMatchObject({ code: "ENOENT" });
});

it("rolls back replacements on manifest failure and can retry after a sticker disappears", async () => {
  const { library, packId, ids, inputs, reopen } = await setup();
  const before = await reopen();
  for (const input of inputs) await fs.writeFile(input.stagedPath, "new");
  vi.spyOn(fs, "writeFile").mockRejectedValueOnce(Error("disk full"));
  await expect(library.recordConversionResults(packId, inputs)).rejects.toThrow(
    "disk full",
  );
  expect(await reopen()).toEqual(before);
  for (const sticker of before.stickers)
    expect(await fs.readFile(sticker.absolutePath, "utf8")).toBe("old");
  await library.deleteSticker({ packId, stickerId: ids[1]! });
  await expect(library.recordConversionResults(packId, inputs)).rejects.toThrow(
    /not found/,
  );
  for (const input of inputs)
    expect(await fs.readFile(input.stagedPath, "utf8")).toBe("new");
  await library.recordConversionResult(packId, inputs[0]!);
  expect(
    await fs.readFile((await reopen()).stickers[0]!.absolutePath, "utf8"),
  ).toBe("new");
});

it("commits different choices together and rejects a stale fill without overwriting edits", async () => {
  const { library, packId, ids, reopen } = await setup();
  const assignments = ids.map((stickerId, i) => ({
    stickerId,
    emojis: [["😄"], ["🐈", "❤️"], ["👋"]][i],
  }));
  await library.setStickerEmojis({ packId, stickerId: ids[2], emojis: ["😎"] });
  await expect(
    library.fillEmptyEmojis({ packId, assignments }),
  ).rejects.toThrow(/changed/);
  expect((await reopen()).stickers.map((item) => item.emojiList)).toEqual([
    [],
    [],
    ["😎"],
  ]);
  await library.fillEmptyEmojis({
    packId,
    assignments: assignments.slice(0, 2),
  });
  expect((await reopen()).stickers.map((item) => item.emojiList)).toEqual([
    ["😄"],
    ["🐈", "❤️"],
    ["😎"],
  ]);
  await library.setStickerEmojis({ packId, stickerId: ids[0], emojis: ["😇"] });
  await library.undoEmojiFill({ packId, assignments: assignments.slice(0, 2) });
  expect((await reopen()).stickers.map((item) => item.emojiList)).toEqual([
    ["😇"],
    [],
    ["😎"],
  ]);
});
