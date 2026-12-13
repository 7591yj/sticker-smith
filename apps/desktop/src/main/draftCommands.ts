import {
  importFilesSchema,
  renamePackSchema,
  reorderStickerSchema,
  setManyStickerEmojisSchema,
} from "@sticker-smith/shared";
import type { DraftGuard, LibraryService } from "./services/library/service";

export function draftCommands(library: LibraryService) {
  return {
    rename(input: unknown, guard?: DraftGuard) {
      return library.renamePack(renamePackSchema.parse(input), guard);
    },
    reorder(input: unknown, guard?: DraftGuard) {
      return library.reorderSticker(reorderStickerSchema.parse(input), guard);
    },
    setEmojis(input: unknown, guard?: DraftGuard) {
      return library.setManyStickerEmojis(
        setManyStickerEmojisSchema.parse(input),
        guard,
      );
    },
    importFiles(input: unknown, guard?: DraftGuard) {
      const { packId, filePaths } = importFilesSchema.required().parse(input);
      return library.importFiles(packId, filePaths, false, guard);
    },
  };
}
