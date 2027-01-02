import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestLibrary } from "./testLibrary";
import { shell } from "electron";
import { PackRepository } from "../src/main/services/pack/repository";
import { ShellService } from "../src/main/services/shellService";

beforeEach(() => {
  vi.clearAllMocks();
  if (process.platform === "linux") vi.stubEnv("PATH", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function setup() {
  const { library, settings } = await createTestLibrary();
  const { id: packId, rootPath } = await library.createPack({ name: "Reveal" });
  const service = new ShellService(library);
  const folder = path.join(rootPath, "webm");
  const repo = new PackRepository(settings);
  const record = await repo.readPackRecordFromRoot(rootPath);
  return { packId, rootPath, service, folder, repo, record };
}

it("reveals a sticker and its folder without scanning pack media", async () => {
  const { packId, rootPath, service, folder, repo, record } = await setup();
  record.stickers = ["one.webm", "two.webm"].map((relativePath, order) => ({
    id: relativePath,
    packId,
    order,
    relativePath,
    originalFileName: null,
    emojiList: [],
    sizeBytes: 3,
    sha256: "abc",
    importedAt: record.createdAt,
    updatedAt: record.createdAt,
    downloadState: "ready",
  }));
  for (const item of record.stickers)
    await fs.writeFile(path.join(folder, item.relativePath), "abc");
  await repo.writePackRecord(rootPath, record);

  const stat = vi.spyOn(fs, "stat");
  const open = vi.spyOn(fs, "open");
  const access = vi.spyOn(fs, "access");
  await service.revealSticker({ packId, relativePath: "one.webm" });
  await service.revealSticker({ packId });

  const target = path.join(folder, "one.webm");
  expect(access.mock.calls).toEqual([[target]]);
  expect(shell.showItemInFolder).toHaveBeenCalledWith(target);
  expect(shell.openPath).toHaveBeenCalledWith(folder);
  for (const item of record.stickers) {
    const media = path.join(folder, item.relativePath);
    expect(stat).not.toHaveBeenCalledWith(media);
    expect(open).not.toHaveBeenCalledWith(media, "r");
  }
});

it("rejects a missing target before invoking the shell", async () => {
  const { service, packId } = await setup();
  await expect(
    service.revealSticker({ packId, relativePath: "missing.webm" }),
  ).rejects.toMatchObject({ code: "ENOENT" });
  expect(shell.showItemInFolder).not.toHaveBeenCalled();
});

it("rechecks the pack identity before creating and opening its folder", async () => {
  const { packId, rootPath, service, folder, repo, record } = await setup();
  await fs.rmdir(folder);
  await service.revealSticker({ packId });
  expect((await fs.stat(folder)).isDirectory()).toBe(true);
  expect(shell.openPath).toHaveBeenCalledWith(folder);

  await repo.writePackRecord(rootPath, { ...record, id: "other" });
  await expect(service.revealSticker({ packId })).rejects.toThrow(
    `Pack not found: ${packId}`,
  );
  expect(shell.openPath).toHaveBeenCalledTimes(1);
});
