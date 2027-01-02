// @vitest-environment node
import fs from "node:fs/promises";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { createTestLibrary } from "./testLibrary";
import { LibraryService } from "../src/main/services/library/service";

it("lists only current packs and leaves unsupported or malformed manifests untouched", async () => {
  const { library } = await createTestLibrary();
  const current = await library.createPack({ name: "Current" });
  const base = path.dirname(current.rootPath);
  async function fixture(name: string, text: string) {
    const folder = path.join(base, name);
    await fs.mkdir(folder);
    const file = path.join(folder, "pack.json");
    await fs.writeFile(file, text);
    return file;
  }
  const original = JSON.stringify({
    schemaVersion: 3,
    source: "local",
    name: "Old",
    slug: "old",
    id: "old",
    iconAssetId: null,
    createdAt: current.createdAt,
    updatedAt: current.createdAt,
    assets: [],
    outputs: [],
  });
  const old = await fixture("old", original);
  const bad = await fixture("telegram-corrupt", "{");
  const future = await fixture("future", '{"schemaVersion":99}');
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  expect(await library.listPacks()).toMatchObject([{ id: current.id }]);
  expect(new Set(library.recoveryFolders())).toEqual(
    new Set([old, bad, future].map((file) => path.dirname(file))),
  );
  expect(await fs.readFile(old, "utf8")).toBe(original);
  expect(await fs.readFile(bad, "utf8")).toBe("{");
  expect(await fs.readFile(future, "utf8")).toContain("99");
});

it("preserves the valid backup on the first edit after recovery", async () => {
  const { settings, library } = await createTestLibrary();
  const current = await library.createPack({ name: "Current" });
  const file = path.join(current.rootPath, "pack.json");
  const original = await fs.readFile(file, "utf8");
  await fs.writeFile(file + ".bak", original);
  await fs.writeFile(file, "{");
  const reopened = new LibraryService(settings);
  await reopened.renamePack({ packId: current.id, name: "Restored" });
  expect(await fs.readFile(file + ".bak", "utf8")).toBe(original);
  expect(
    (await new LibraryService(settings).getPack(current.id)).pack.name,
  ).toBe("Restored");
});

it("moves deleted packs to the library trash", async () => {
  const { settings, library } = await createTestLibrary();
  const current = await library.createPack({ name: "Current" });
  await library.deletePack({ packId: current.id });
  expect(
    await fs.readdir(path.join(settings.getLibraryRoot(), "trash")),
  ).toHaveLength(1);
});

it("reads the latest pack revision after another library edits the draft", async () => {
  const { settings, library } = await createTestLibrary();
  const pack = await library.createPack({ name: "Original" });
  expect(await library.getPackRevision(pack.id)).toBe(pack.updatedAt);
  const edited = await new LibraryService(settings).renamePack({
    packId: pack.id,
    name: "Edited",
  });
  expect(edited.updatedAt).not.toBe(pack.updatedAt);
  expect(await library.getPackRevision(pack.id)).toBe(edited.updatedAt);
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
  await expect(library.getPackRevision(first.id)).rejects.toThrow(/not found/);
  expect((await library.getPack("other")).pack.name).toBe("Other");
});
