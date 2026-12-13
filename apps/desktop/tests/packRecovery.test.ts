// @vitest-environment node
import fs from "node:fs/promises";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { createTestLibrary, tags } from "./testLibrary";
import { LibraryService } from "../src/main/services/library/service";

it("opens mixed versions without changing originals and keeps beta sources, order and cover on first edit", async () => {
  const { settings, library } = await createTestLibrary();
  const current = await library.createPack({ name: "Current" });
  const base = path.dirname(current.rootPath);
  async function fixture(name: string, text: string) {
    const folder = path.join(base, name);
    await fs.mkdir(folder);
    const file = path.join(folder, "pack.json");
    await fs.writeFile(file, text);
    return file;
  }
  const createdAt = current.createdAt;
  const beta = {
    schemaVersion: 3,
    source: "local",
    name: "Beta",
    slug: "beta",
    id: "old",
    iconAssetId: "cover",
    createdAt,
    updatedAt: createdAt,
    telegramShortName: "sample_pack",
    assets: ["a", "cover", "b"].map((id, order) => ({
      packId: "old",
      id,
      order,
      relativePath: id + ".png",
      kind: "png",
      originalFileName: id + ".png",
      originalImportPath: null,
      emojiList: tags,
      importedAt: createdAt,
      downloadState: "ready",
    })),
    outputs: ["cover", "a"].map((sourceAssetId, order) => ({
      packId: "old",
      sourceAssetId,
      mode: order ? "sticker" : "icon",
      order,
      relativePath: order ? "out.webm" : "icon.webm",
      sizeBytes: 5,
      sha256: "hash",
      updatedAt: createdAt,
    })),
  };
  const original = JSON.stringify(beta);
  const file = await fixture("old", original);
  const bad = await fixture("telegram-corrupt", "{");
  const future = await fixture("future", '{"schemaVersion":99}');
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  expect(await library.listPacks()).toHaveLength(2);
  const details = await library.getPack("old");
  expect(details.pack).toMatchObject({
    iconStickerId: "cover",
    telegramShortName: "sample_pack",
  });
  expect(details.stickers).toMatchObject([
    {
      id: "a",
      sourceRelativePath: "a.png",
      relativePath: "out.webm",
      emojiList: tags,
    },
    { id: "cover", relativePath: "icon.webm" },
    { id: "b", downloadState: "missing" },
  ]);
  expect(await fs.readFile(file, "utf8")).toBe(original);
  await library.renamePack({ packId: "old", name: "Restored" });
  await library.renamePack({ packId: "old", name: "Restored twice" });
  expect((await new LibraryService(settings).getPack("old")).pack.name).toBe(
    "Restored twice",
  );
  expect(await fs.readFile(file + ".v3", "utf8")).toBe(original);
  expect(await fs.readFile(bad, "utf8")).toBe("{");
  expect(await fs.readFile(future, "utf8")).toContain("99");
  await library.deletePack({ packId: current.id });
  expect(
    await fs.readdir(path.join(settings.getLibraryRoot(), "trash")),
  ).toHaveLength(1);
});

it("refreshes the folder index after a move or a different manifest replaces it", async () => {
  const { library } = await createTestLibrary();
  const first = await library.createPack({ name: "First" });
  const moved = first.rootPath + "-moved";
  await fs.rename(first.rootPath, moved);
  expect((await library.getPack(first.id)).pack.rootPath).toBe(moved);
  const file = path.join(moved, "pack.json");
  const record = JSON.parse(await fs.readFile(file, "utf8"));
  await fs.writeFile(
    file,
    JSON.stringify({ ...record, id: "other", name: "Other" }),
  );
  await expect(
    library.renamePack({ packId: first.id, name: "Wrong" }),
  ).rejects.toThrow(/not found/);
  expect((await library.getPack("other")).pack.name).toBe("Other");
});
