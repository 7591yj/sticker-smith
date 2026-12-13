import path from "node:path";
import type { ConversionTask, StickerPackDetails } from "@sticker-smith/shared";

export function buildConversionTasks(
  details: StickerPackDetails,
  stickerIds?: string[],
): ConversionTask[] {
  const selectedStickerIds = stickerIds ? new Set(stickerIds) : null;
  const sortedStickers = [...details.stickers].sort(
    (left, right) =>
      left.order - right.order || left.id.localeCompare(right.id),
  );
  const tasks: ConversionTask[] = [];
  for (const sticker of sortedStickers) {
    if (selectedStickerIds && !selectedStickerIds.has(sticker.id)) continue;
    tasks.push({
      stickerId: sticker.id,
      trim: sticker.trim,
      sourcePath: sticker.sourceRelativePath
        ? path.join(details.pack.rootPath, "source", sticker.sourceRelativePath)
        : sticker.absolutePath,
      mode:
        sticker.pendingIcon ||
        (sticker.id === details.pack.iconStickerId && !sticker.telegram)
          ? "icon"
          : "sticker",
      outputPath: sticker.absolutePath,
    });
  }
  return tasks;
}
