import fs from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import type { StickerPackRecord, TelegramPackSummary } from "@sticker-smith/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  findStickerOrThrow,
  importStickerFiles,
  markTelegramMirrorStale,
  normalizeStickerRelativePath,
  setPackIconSticker,
  telegramPackHasPendingEdits,
} from "../src/main/services/library/helpers";

type RecordSticker = StickerPackRecord["stickers"][number];

function sticker(overrides: Partial<RecordSticker> = {}): RecordSticker {
  return {
    id: "sticker-1",
    packId: "pack-1",
    order: 0,
    relativePath: "nested/sticker-1.webm",
    originalFileName: "sticker-1.webm",
    emojiList: [],
    sizeBytes: 1,
    sha256: null,
    importedAt: "2026-03-12T00:00:00.000Z",
    updatedAt: "2026-03-12T00:00:00.000Z",
    downloadState: "ready",
    ...overrides,
  };
}

function telegram(overrides: Partial<TelegramPackSummary> = {}): TelegramPackSummary {
  return {
    stickerSetId: "100",
    shortName: "telegram_pack",
    title: "Telegram Pack",
    format: "video",
    syncState: "synced",
    lastSyncedAt: "2026-03-12T00:00:00.000Z",
    lastSyncError: "previous error",
    publishedFromLocalPackId: null,
    ...overrides,
  };
}

function record(overrides: Partial<StickerPackRecord> = {}): StickerPackRecord {
  return {
    schemaVersion: 4,
    id: "pack-1",
    source: "local",
    name: "Sample Pack",
    slug: "sample-pack",
    iconStickerId: null,
    telegramShortName: null,
    createdAt: "2026-03-12T00:00:00.000Z",
    updatedAt: "2026-03-12T00:00:00.000Z",
    stickers: [sticker()],
    ...overrides,
  };
}

describe("libraryServiceHelpers", () => {
  it("normalizes user-provided sticker relative paths", () => {
    expect(normalizeStickerRelativePath("\\\\nested\\sticker.webm")).toBe("nested/sticker.webm");
    expect(normalizeStickerRelativePath("///nested/sticker.webm")).toBe("nested/sticker.webm");
  });

  it("finds stickers with the existing service error message", () => {
    const pack = record();

    expect(findStickerOrThrow(pack, "sticker-1")).toBe(pack.stickers[0]);
    expect(() => findStickerOrThrow(pack, "missing")).toThrow("Sticker not found: missing");
  });

  it("marks Telegram mirrors stale without changing unsupported mirrors", () => {
    const pack = record({ telegram: telegram() });
    markTelegramMirrorStale(pack);
    expect(pack.telegram?.syncState).toBe("stale");
    expect(pack.telegram?.lastSyncError).toBeNull();

    const unsupported = record({ telegram: telegram({ syncState: "unsupported" }) });
    markTelegramMirrorStale(unsupported);
    expect(unsupported.telegram?.syncState).toBe("unsupported");
    expect(unsupported.telegram?.lastSyncError).toBe("previous error");
  });

  it("treats stale Telegram mirrors as pending even after deleted stickers disappear", () => {
    const pack = record({ telegram: telegram({ syncState: "stale" }), stickers: [] });

    expect(telegramPackHasPendingEdits(pack)).toBe(true);
  });

  it("sets pack icon and Telegram thumbnail path", () => {
    const pack = record({ telegram: telegram() });

    setPackIconSticker(pack, "/library/packs/sample", "sticker-1");

    expect(pack.iconStickerId).toBe("sticker-1");
    expect(pack.telegram?.thumbnailPath).toBe("/library/packs/sample/webm/nested/sticker-1.webm");
    expect(pack.telegram?.syncState).toBe("stale");
  });
});

describe("importStickerFiles", () => {
  const files = Array.from({ length: 120 }, (_, index) => `${index}.png`);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stops scheduling copies on the first failure without changing the pack", async () => {
    const pack = record();
    const failure = new Error("first failure");
    vi.spyOn(fs, "mkdir").mockResolvedValue(undefined);
    const copy = vi
      .spyOn(fs, "copyFile")
      .mockResolvedValue(undefined)
      .mockRejectedValueOnce(failure);

    await expect(importStickerFiles(pack, "/pack", files)).rejects.toBe(failure);
    await setImmediate();

    expect(copy).toHaveBeenCalledTimes(16);
    expect(pack.stickers).toEqual([sticker()]);
  });

  it("copies all supported files and preserves input order across batches", async () => {
    const pack = record({ stickers: [] });
    vi.spyOn(fs, "mkdir").mockResolvedValue(undefined);
    const copy = vi.spyOn(fs, "copyFile").mockResolvedValue(undefined);

    const { imported, skipped } = await importStickerFiles(pack, "/pack", [...files, "skip.txt"]);

    expect(copy.mock.calls.map(([source]) => source)).toEqual(files);
    expect(imported.map((item) => item.originalFileName)).toEqual(files);
    expect(pack.stickers).toHaveLength(files.length);
    expect(skipped).toEqual(["skip.txt"]);
  });
});
