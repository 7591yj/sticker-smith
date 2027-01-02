import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { expect, it, vi } from "vitest";
import type { TelegramMirrorUpsertInput } from "../src/main/services/telegram/mirror/store";
import { createTestLibrary, tags } from "./testLibrary";

function mirrorInput(count: number) {
  const input: TelegramMirrorUpsertInput = {
    stickerSetId: "91",
    title: "Sample",
    shortName: "sample_pack",
    format: "video",
    thumbnailPath: null,
    syncState: "idle",
    publishedFromLocalPackId: null,
    lastSyncedAt: null,
    stickers: Array.from({ length: count }, (_, position) => ({
      relativePath: `sticker-${position}.webm`,
      emojiList: tags,
      downloadState: "missing",
      telegram: {
        stickerId: String(position + 1),
        fileId: null,
        fileUniqueId: null,
        position,
        baselineStickerHash: null,
      },
    })),
  };
  return input;
}

it("skips sticker file checks for a new mirror with all missing stickers", async () => {
  const { library } = await createTestLibrary();
  const access = vi.spyOn(fs, "access");
  const { record } = await library.upsertTelegramMirror(mirrorInput(120));
  const probes = access.mock.calls.filter(([file]) =>
    String(file).endsWith(".webm"),
  );
  expect(probes).toHaveLength(0);
  expect(record.stickers).toHaveLength(120);
  expect(record.stickers.every((s) => s.downloadState === "missing")).toBe(
    true,
  );
});

it("finds downloaded files when refreshing an existing mirror", async () => {
  const { library } = await createTestLibrary();
  const input = mirrorInput(1);
  const { record, rootPath } = await library.upsertTelegramMirror(input);
  const sticker = record.stickers[0]!;
  await fs.writeFile(path.join(rootPath, "webm", sticker.relativePath), "data");
  const refreshed = await library.upsertTelegramMirror(input);
  expect(refreshed.record.stickers[0]).toMatchObject({
    id: sticker.id,
    downloadState: "ready",
    sizeBytes: 4,
  });
});

it("checks sticker files when any sticker has a supplied ID", async () => {
  const { library } = await createTestLibrary();
  const input = mirrorInput(2);
  input.stickers[1]!.id = randomUUID();
  const access = vi.spyOn(fs, "access");
  const { rootPath, record } = await library.upsertTelegramMirror(input);
  for (const sticker of record.stickers) {
    expect(access).toHaveBeenCalledWith(
      path.join(rootPath, "webm", sticker.relativePath),
    );
  }
});

it("marks a ready sticker missing when its file is absent on first sync", async () => {
  const { library } = await createTestLibrary();
  const input = mirrorInput(2);
  input.stickers[1]!.downloadState = "ready";
  const { record } = await library.upsertTelegramMirror(input);
  expect(record.stickers[1]!.downloadState).toBe("missing");
});
