import fs from "node:fs/promises";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { createTestLibrary } from "./testLibrary";
import { createDefaultTelegramSummary } from "../src/main/services/pack/normalizer";
import { PackRepository } from "../src/main/services/pack/repository";

async function fixture() {
  const { library, settings } = await createTestLibrary();
  const writer = new PackRepository(settings);
  async function mirror(name: string, dirty = false) {
    const { rootPath, id } = await library.createPack({ name });
    const record = await writer.readPackRecordFromRoot(rootPath);
    record.source = "telegram";
    const telegram = createDefaultTelegramSummary({
      stickerSetId: id,
      title: name,
      shortName: "test_name",
      dirty,
    });
    record.telegram = telegram;
    await writer.writePackRecord(rootPath, record);
    return { rootPath, record, telegram };
  }
  return { library, writer, mirror };
}

it("checks each manifest once and notices external edits between warnings", async () => {
  const { library, writer, mirror } = await fixture();
  await library.createPack({ name: "Local" });
  const { rootPath, record, telegram } = await mirror("Bravo");
  const first = await mirror("Alpha", true);
  const ignored = await mirror("Unsupported", true);
  ignored.telegram.syncState = "unsupported";
  await writer.writePackRecord(ignored.rootPath, ignored.record);
  const alpha = { packId: first.record.id, name: "Alpha" };
  expect(await library.getTelegramPacksWithPendingEdits()).toEqual([alpha]);
  telegram.dirty = true;
  await writer.writePackRecord(rootPath, record);
  const stat = vi.spyOn(fs, "stat");
  expect(await library.getTelegramPacksWithPendingEdits()).toEqual([
    alpha,
    { packId: record.id, name: "Bravo" },
  ]);
  expect(
    stat.mock.calls.filter(([file]) => String(file).endsWith("pack.json")),
  ).toHaveLength(4);
});

it("includes a recovered draft once even when another folder has the same ID", async () => {
  const { library, writer, mirror } = await fixture();
  const { record, rootPath } = await mirror("Original", true);
  const file = path.join(rootPath, "pack.json");
  await fs.copyFile(file, file + ".bak");
  await fs.writeFile(file, "{");
  const copy = await mirror("Copy");
  copy.record.id = record.id;
  await writer.writePackRecord(copy.rootPath, copy.record);
  const original = { packId: record.id, name: "Original" };
  expect(await library.getTelegramPacksWithPendingEdits()).toEqual([original]);
  copy.telegram.dirty = true;
  await writer.writePackRecord(copy.rootPath, copy.record);
  expect(await library.getTelegramPacksWithPendingEdits()).toEqual([
    { packId: record.id, name: "Copy" },
  ]);
});
