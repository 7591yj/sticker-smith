// @vitest-environment node
import fs from "node:fs/promises";
import path from "node:path";
import { stickerPackRecordSchema } from "@sticker-smith/shared";
import { expect, it, vi } from "vitest";
import { createTestLibrary } from "./testLibrary";
import * as backend from "../src/main/services/converter/backendProcess";
import { ConverterService } from "../src/main/services/converter/service";
import { LibraryService } from "../src/main/services/library/service";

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

it("fills only untouched imports and undoes the whole automatic edit in one step", async () => {
  const { library, packId, ids, reopen } = await setup();
  const assignments = (await reopen()).stickers.map((s, i) => ({
    stickerId: s.id,
    emojis: ["😄"],
    expectedSha256: i === 2 ? "0".repeat(64) : s.sha256!,
  }));
  await library.setStickerEmojis({ packId, stickerId: ids[1], emojis: ["🐈"] });
  await library.fillEmptyEmojis({ packId, assignments });
  const saved = await reopen();
  expect(saved.stickers.map((s) => s.emojiList)).toEqual([["😄"], ["🐈"], []]);
  await library.fillEmptyEmojis({ packId, assignments });
  expect((await reopen()).pack.updatedAt).toBe(saved.pack.updatedAt);
  await library.undo({ packId, revision: saved.pack.updatedAt });
  expect((await reopen()).stickers.map((s) => s.emojiList)).toEqual([
    [],
    ["🐈"],
    [],
  ]);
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

it("undoes a batch in reverse order and refuses to overwrite newer work", async () => {
  const { library, packId, ids, reopen } = await setup();
  await library.setStickerEmojis({
    packId,
    stickerId: ids[0]!,
    emojis: ["⭐"],
  });
  await library.setManyStickerEmojis({
    packId,
    stickerIds: ids,
    emojis: ["🍑"],
  });
  await library.reorderSticker({
    packId,
    stickerId: ids[2]!,
    beforeStickerId: ids[0]!,
  });
  await library.deleteManyStickers({ packId, stickerIds: ids });
  expect((await library.getPack(packId)).canUndo).toBe(true);
  const undo = async () =>
    library.undo({ packId, revision: (await reopen()).pack.updatedAt });
  expect((await undo()).stickers.map((s) => s.id)).toEqual([
    ids[2],
    ids[0],
    ids[1],
  ]);
  expect((await undo()).stickers.map((s) => s.id)).toEqual(ids);
  expect((await undo()).stickers.map((s) => s.emojiList)).toEqual([
    ["⭐"],
    [],
    [],
  ]);
  const after = await reopen();
  expect(after.stickers.every((s) => s.downloadState === "ready")).toBe(true);
  await library.renamePack({ packId, name: "Later edit" });
  await expect(
    library.undo({ packId, revision: after.pack.updatedAt }),
  ).rejects.toThrow(/changed/);
  expect((await reopen()).pack.name).toBe("Later edit");
});

it("redoes multiple changes, rejects stale revisions and clears redo on a new edit", async () => {
  const { library, packId, ids, reopen } = await setup();
  const current = async () => ({
    packId,
    revision: (await reopen()).pack.updatedAt,
  });
  const edit = async (emoji: string) =>
    library.setStickerEmojis({ packId, stickerId: ids[0]!, emojis: [emoji] });
  await edit("⭐");
  await library.deleteManyStickers({ packId, stickerIds: ids });
  const stale = await current();
  await library.undo(stale);
  await library.undo(await current());
  expect((await library.getPack(packId)).canRedo).toBe(true);
  await expect(library.redo(stale)).rejects.toThrow(/changed/);
  expect((await library.redo(await current())).stickers[0]?.emojiList).toEqual([
    "⭐",
  ]);
  expect((await library.redo(await current())).stickers).toHaveLength(0);
  await library.undo(await current());
  await edit("🍑");
  expect((await library.getPack(packId)).canRedo).toBe(false);
  await expect(library.redo(await current())).rejects.toThrow(/changed/);
});

it("preserves converted files through undo and redo when conversion finishes between edits", async () => {
  const { library, packId, inputs, ids, reopen } = await setup();
  const current = async () => ({
    packId,
    revision: (await reopen()).pack.updatedAt,
  });
  await library.setStickerEmojis({
    packId,
    stickerId: ids[0]!,
    emojis: ["☀️"],
  });
  await library.renamePack({ packId, name: "Renamed" });
  await library.undo(await current());
  const input = inputs[0]!;
  await fs.writeFile(input.stagedPath, "updated");
  await library.recordConversionResults(packId, [{ ...input, sizeBytes: 7 }]);
  const details = await library.getPack(packId);
  expect(details.undoLabel).toBe("emoji edit");
  expect(details.redoLabel).toBe("pack rename");
  const undid = await library.undo(await current());
  expect(undid.stickers[0]).toMatchObject({
    sizeBytes: 7,
    sha256: details.stickers[0]!.sha256,
    emojiList: [],
  });
  await library.redo(await current());
  const redid = await library.redo(await current());
  expect(redid.pack.name).toBe("Renamed");
  expect(redid.stickers[0]).toMatchObject({
    sizeBytes: 7,
    sha256: details.stickers[0]!.sha256,
    emojiList: ["☀️"],
  });
  expect(await fs.readFile(redid.stickers[0]!.absolutePath!, "utf8")).toBe(
    "updated",
  );
});

it("keeps exactly twenty recent edits in each direction", async () => {
  const { library, packId, ids } = await setup();
  for (let i = 0; i < 21; i++)
    await library.setStickerEmojis({
      packId,
      stickerId: ids[0]!,
      emojis: [i % 2 ? "🌲" : "🔥"],
    });
  for (const direction of ["undo", "redo"] as const) {
    for (let i = 0; i < 20; i++) {
      const { pack } = await library.getPack(packId);
      await library[direction]({ packId, revision: pack.updatedAt });
    }
    const details = await library.getPack(packId);
    expect(direction === "undo" ? details.canUndo : details.canRedo).toBe(
      false,
    );
    expect(details.stickers[0]?.emojiList).toEqual(["🔥"]);
  }
});

it("moves a noncontiguous selection in pack order as one undoable edit", async () => {
  const { library, packId, ids, reopen } = await setup();
  const order = async () => (await reopen()).stickers.map((item) => item.id);
  const reference = async () => ({
    packId,
    revision: (await reopen()).pack.updatedAt,
  });
  await library.reorderSticker({
    packId,
    stickerIds: [ids[2]!, ids[0]!],
    beforeStickerId: ids[1]!,
  });
  const reordered = [ids[0], ids[2], ids[1]];
  expect(await order()).toEqual(reordered);
  await library.undo(await reference());
  expect(await order()).toEqual(ids);
  await library.redo(await reference());
  expect(await order()).toEqual(reordered);
  for (const stickerIds of [
    [ids[0]!, "missing"],
    [ids[0]!, ids[0]!],
    [ids[1]!, ids[2]!],
  ]) {
    await expect(
      library.reorderSticker({ packId, stickerIds, beforeStickerId: ids[1]! }),
    ).rejects.toThrow();
    expect(await order()).toEqual(reordered);
  }
});

it("checks only requested preview files against the latest manifest", async () => {
  const { library, packId, ids, manifest } = await setup();
  const { stickers } = await library.getPack(packId);
  const record = stickerPackRecordSchema.parse(
    JSON.parse(await fs.readFile(manifest, "utf8")),
  );
  delete record.stickers[0].sourceRelativePath;
  record.updatedAt = new Date(Date.parse(record.updatedAt) + 1).toISOString();
  await fs.writeFile(manifest, JSON.stringify(record));
  await fs.appendFile(stickers[1].absolutePath, "changed");
  await fs.unlink(stickers[2].absolutePath);

  const stat = vi.spyOn(fs, "stat");
  const selection = new Set([ids[0], ids[1], "unknown"]);
  const preview = await library.getPreviewStickers(packId, selection);
  expect(preview).toMatchObject({
    revision: record.updatedAt,
    stickers: [
      { id: ids[0], downloadState: "failed" },
      { id: ids[1], downloadState: "failed" },
    ],
  });
  const scoped = await library.getPack(packId, selection);
  expect(scoped.stickers).toEqual(preview.stickers);
  expect((await library.getPack(packId, new Set())).stickers).toEqual([]);
  expect(stat).not.toHaveBeenCalledWith(stickers[2].absolutePath);
  const full = await library.getPack(packId);
  expect(scoped.pack).toEqual(full.pack);
  expect(full.stickers.slice(0, 2)).toEqual(preview.stickers);
  expect(full.stickers[2].downloadState).toBe("missing");
});

it("checks only matched files before conversion and refreshes every result afterward", async () => {
  const { library, packId, ids, reopen } = await setup();
  const { stickers } = await reopen();
  await fs.unlink(stickers[1].absolutePath);
  const run = vi
    .spyOn(backend, "runConversionBackendProcess")
    .mockRejectedValue(Error("Worker exited"));
  const stat = vi.spyOn(fs, "stat");
  const converter = new ConverterService(library);
  converter.setEventSink((event) => {
    if (event.type !== "job_started") return;
    expect(stat).toHaveBeenCalledWith(stickers[0].absolutePath);
    expect(stat).toHaveBeenCalledWith(stickers[2].absolutePath);
    expect(stat).not.toHaveBeenCalledWith(stickers[1].absolutePath);
  });
  const result = await converter.convert({
    packId,
    stickerIds: [ids[2], "unknown", ids[0], ids[2]],
  });
  expect(
    run.mock.calls.flatMap(([input]) => input.request.tasks),
  ).toMatchObject([{ stickerId: ids[0] }, { stickerId: ids[2] }]);
  expect(result.stickers[1].downloadState).toBe("missing");
  expect(result).toEqual(await reopen());
});

it("returns the verified pack and edit history without starting an unmatched job", async () => {
  const { library, packId, ids } = await setup();
  await library.renamePack({ packId, name: "Renamed" });
  const { pack, stickers } = await library.setStickerEmojis({
    packId,
    stickerId: ids[0],
    emojis: ["🐈"],
  });
  await library.undo({ packId, revision: pack.updatedAt });
  await fs.unlink(stickers[1].absolutePath);
  const converter = new ConverterService(library);
  const emit = vi.fn();
  converter.setEventSink(emit);
  for (const stickerIds of [[], ["unknown"]]) {
    const result = await converter.convert({ packId, stickerIds });
    expect(result).toEqual(await library.getPack(packId));
    expect(result).toMatchObject({
      canUndo: true,
      undoLabel: "pack rename",
      canRedo: true,
      redoLabel: "emoji edit",
    });
    expect(result.stickers[1].downloadState).toBe("missing");
  }
  expect(emit).not.toHaveBeenCalled();
});

it("rechecks selected Telegram media before attempting to preserve its original", async () => {
  const { library, packId, ids, manifest } = await setup();
  const record = stickerPackRecordSchema.parse(
    JSON.parse(await fs.readFile(manifest, "utf8")),
  );
  delete record.stickers[0].sourceRelativePath;
  record.stickers[0].telegram = {
    stickerId: "remote",
    fileId: null,
    fileUniqueId: null,
    position: 0,
    baselineStickerHash: null,
  };
  await fs.writeFile(manifest, JSON.stringify(record));
  const { stickers } = await library.getPack(packId);
  expect(stickers[0].downloadState).toBe("ready");
  await fs.unlink(stickers[0].absolutePath);
  await expect(library.getConversionContext(packId, [ids[0]])).rejects.toThrow(
    "Download the original Telegram media first.",
  );
});
