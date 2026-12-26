import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import type {
  SourceMediaKind,
  StickerItem,
  StickerPackRecord,
} from "@sticker-smith/shared";
import { hashEmojiList, supportedMediaKinds } from "@sticker-smith/shared";

import { resolvePackPaths } from "../pack/repository";
import { markStickerFileReady } from "../pack/stickerFileState";
import { isWithinDirectory, pathExists } from "../../utils/fsUtils";
import { nowIso } from "../../utils/timeUtils";

const supportedMediaKindsSet = new Set<SourceMediaKind>(supportedMediaKinds);

export function slugify(value: string) {
  return (
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "pack"
  );
}

function extToKind(filePath: string): SourceMediaKind | null {
  const extension = path.extname(filePath).slice(1).toLowerCase();
  return supportedMediaKindsSet.has(extension as SourceMediaKind)
    ? (extension as SourceMediaKind)
    : null;
}

function stickerRelativePath(stickerId: string) {
  return `${stickerId}.webm`;
}

export async function collectFiles(directoryPath: string): Promise<string[]> {
  const entries = await fs.readdir(directoryPath, { withFileTypes: true });
  const result: string[] = [];
  for (const entry of entries) {
    const absolutePath = path.join(directoryPath, entry.name);
    if (entry.isDirectory()) result.push(...(await collectFiles(absolutePath)));
    else if (entry.isFile()) result.push(absolutePath);
  }
  return result.sort((a, b) => a.localeCompare(b));
}

function nextStickerOrder(record: StickerPackRecord) {
  return (
    record.stickers.reduce((max, sticker) => Math.max(max, sticker.order), -1) +
    1
  );
}

export async function importStickerFiles(
  record: StickerPackRecord,
  rootPath: string,
  filePaths: string[],
  pendingIcon = false,
) {
  const skipped: string[] = [];
  const { sourceRoot } = resolvePackPaths(rootPath);
  await fs.mkdir(sourceRoot, { recursive: true });

  let order = nextStickerOrder(record);
  const now = nowIso();
  const staged: Array<{
    filePath: string;
    absolutePath: string;
    recordSticker: StickerPackRecord["stickers"][number];
  }> = [];

  for (const filePath of filePaths) {
    const kind = extToKind(filePath);
    if (!kind) {
      skipped.push(filePath);
      continue;
    }
    const id = randomUUID();
    const relativePath = stickerRelativePath(id);
    const sourceRelativePath = `${id}.${kind}`;
    const absolutePath = path.join(sourceRoot, sourceRelativePath);
    staged.push({
      filePath,
      absolutePath,
      recordSticker: {
        id,
        packId: record.id,
        order: order++,
        relativePath,
        sourceRelativePath,
        pendingIcon: pendingIcon || undefined,
        originalFileName: path.basename(filePath),
        emojiList: [],
        sizeBytes: 0,
        sha256: null,
        importedAt: now,
        updatedAt: now,
        downloadState: "missing",
      },
    });
  }

  const concurrency = Math.min(16, staged.length);
  let nextIndex = 0;
  let failed = false;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (!failed && nextIndex < staged.length) {
        const entry = staged[nextIndex++]!;
        try {
          await fs.copyFile(entry.filePath, entry.absolutePath);
        } catch (error) {
          failed = true;
          throw error;
        }
      }
    }),
  );

  const imported: StickerItem[] = [];
  for (const entry of staged) {
    record.stickers.push(entry.recordSticker);
    imported.push({ ...entry.recordSticker, absolutePath: entry.absolutePath });
  }

  return { imported, skipped };
}

export function reorderStickers(
  record: StickerPackRecord,
  stickerIds: string[],
  beforeStickerId: string | null,
) {
  const selected = new Set(stickerIds);
  const ordered = [...record.stickers].sort(
    (a, b) => a.order - b.order || a.id.localeCompare(b.id),
  );
  const moved = ordered.filter((item) => selected.has(item.id));
  if (!moved.length || moved.length !== stickerIds.length)
    throw new Error("Sticker not found or repeated in selection");
  const stickers = ordered.filter((item) => !selected.has(item.id));
  const next =
    beforeStickerId === null
      ? stickers.length
      : stickers.findIndex((item) => item.id === beforeStickerId);
  if (next === -1) throw new Error(`Sticker not found: ${beforeStickerId}`);

  stickers.splice(next, 0, ...moved);
  stickers.forEach((sticker, order) => {
    sticker.order = order;
  });
  record.stickers = stickers;
}

export function findStickerOrThrow(
  record: StickerPackRecord,
  stickerId: string,
) {
  const sticker = record.stickers.find((item) => item.id === stickerId);
  if (!sticker) throw new Error(`Sticker not found: ${stickerId}`);
  return sticker;
}

export function markTelegramMirrorStale(record: StickerPackRecord) {
  if (record.telegram && record.telegram.syncState !== "unsupported") {
    record.telegram.dirty = true;
    record.telegram.syncState = "stale";
    record.telegram.lastSyncError = null;
  }
}

export function normalizeStickerRelativePath(relativePath: string) {
  return relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
}

export function setPackIconSticker(
  record: StickerPackRecord,
  rootPath: string,
  stickerId: string | null,
) {
  if (
    stickerId &&
    !record.stickers.some((sticker) => sticker.id === stickerId)
  ) {
    throw new Error(`Sticker not found in pack: ${stickerId}`);
  }

  record.iconStickerId = stickerId;
  const sticker = stickerId ? findStickerOrThrow(record, stickerId) : null;
  if (record.telegram) {
    record.telegram.coverChanged = true;
    record.telegram.thumbnailPath = sticker
      ? path.join(resolvePackPaths(rootPath).outputRoot, sticker.relativePath)
      : null;
  }
  markTelegramMirrorStale(record);
}

export async function planStickerRename(
  record: StickerPackRecord,
  rootPath: string,
  stickerId: string,
  nextRelativePathInput: string,
) {
  const sticker = findStickerOrThrow(record, stickerId);
  const nextRelativePath = normalizeStickerRelativePath(nextRelativePathInput);
  const { outputRoot } = resolvePackPaths(rootPath);
  const target = path.resolve(outputRoot, nextRelativePath);
  if (!isWithinDirectory(target, outputRoot) || !/\.webm$/i.test(target))
    throw Error("Invalid output filename.");
  if (target === path.resolve(outputRoot, sticker.relativePath)) return;
  if (
    record.stickers.some((item) => item.relativePath === nextRelativePath) ||
    (await pathExists(target))
  )
    throw Error("Another file already uses that name.");
  const source = path.join(outputRoot, sticker.relativePath);
  sticker.relativePath = nextRelativePath;
  return { source, target };
}

export function applyConversionResult(
  record: StickerPackRecord,
  rootPath: string,
  result: {
    stickerId: string;
    mode: "icon" | "sticker";
    outputFileName: string;
    sizeBytes: number;
    sha256: string;
  },
) {
  const sticker = findStickerOrThrow(record, result.stickerId);
  markStickerFileReady(sticker, {
    relativePath: result.outputFileName,
    sizeBytes: result.sizeBytes,
    sha256: result.sha256,
  });
  if (result.mode === "icon") {
    delete sticker.pendingIcon;
    const previous = record.stickers.find(
      (item) => item.id === record.iconStickerId,
    );
    if (previous && previous.id !== sticker.id && !previous.telegram)
      record.stickers = record.stickers.filter((item) => item !== previous);
    setPackIconSticker(record, rootPath, sticker.id);
  }
  markTelegramMirrorStale(record);
}

export function telegramPackHasPendingEdits(record: StickerPackRecord) {
  if (!record.telegram || record.telegram.syncState === "unsupported")
    return false;
  if (
    record.telegram.dirty ||
    record.telegram.pendingRemovals?.length ||
    record.telegram.syncState === "stale"
  )
    return true;

  return record.stickers
    .filter((item) => item.telegram || item.id !== record.iconStickerId)
    .some((sticker, index) => {
      if (!sticker.telegram) return true;
      const baselineEmojiHash =
        sticker.telegram.baselineEmojiHash ?? hashEmojiList(sticker.emojiList);
      if (
        sticker.sha256 &&
        sticker.sha256 !== sticker.telegram.baselineStickerHash
      )
        return true;
      if (hashEmojiList(sticker.emojiList) !== baselineEmojiHash) return true;
      if (index !== sticker.telegram.position) return true;
      return false;
    });
}

export function removeStickers(
  record: StickerPackRecord,
  stickerIds: string[],
) {
  const ids = new Set(stickerIds);
  const removed = record.stickers.filter((sticker) => ids.has(sticker.id));
  if (removed.length !== ids.size) throw new Error("Sticker not found");

  if (record.telegram) {
    for (const sticker of removed) {
      if (!sticker.telegram) continue;
      const removals = (record.telegram.pendingRemovals ??= []);
      removals.push({
        ...sticker.telegram,
        baselineEmojiHash:
          sticker.telegram.baselineEmojiHash ??
          hashEmojiList(sticker.emojiList),
      });
    }
  }
  record.stickers = record.stickers.filter((sticker) => !ids.has(sticker.id));
  if (record.iconStickerId && ids.has(record.iconStickerId)) {
    record.iconStickerId = null;
    if (record.telegram) {
      record.telegram.coverChanged = true;
      record.telegram.thumbnailPath = null;
    }
  }
  return removed;
}
