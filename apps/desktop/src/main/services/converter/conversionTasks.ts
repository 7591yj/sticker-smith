import path from "node:path";
import type {
  ConversionTask,
  StickerItem,
  StickerPack,
} from "@sticker-smith/shared";

export function buildConversionTasks(
  pack: StickerPack,
  selected: StickerItem[],
) {
  const sortedStickers = [...selected].sort(
    (left, right) =>
      left.order - right.order || left.id.localeCompare(right.id),
  );
  const tasks: ConversionTask[] = [];
  for (const sticker of sortedStickers) {
    tasks.push({
      stickerId: sticker.id,
      trim: sticker.trim,
      sourcePath: sticker.sourceRelativePath
        ? path.join(pack.rootPath, "source", sticker.sourceRelativePath)
        : sticker.absolutePath,
      mode:
        sticker.pendingIcon ||
        (sticker.id === pack.iconStickerId && !sticker.telegram)
          ? "icon"
          : "sticker",
      outputPath: sticker.absolutePath,
    });
  }
  return tasks;
}
