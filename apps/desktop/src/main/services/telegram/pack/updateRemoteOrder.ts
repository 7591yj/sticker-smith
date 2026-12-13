import type {
  TelegramPackMutationServiceOptions,
  PackSticker,
} from "./mutationTypes";
import type { TelegramRemoteStickerSet } from "../tdlib/service";

export async function reorderRemoteStickers(
  options: TelegramPackMutationServiceOptions,
  remoteSet: TelegramRemoteStickerSet,
  items: PackSticker[],
  checkpoint: () => Promise<void>,
) {
  const order = remoteSet.stickers.slice();
  for (const [position, sticker] of items.entries()) {
    const index = order.findIndex(
      (s) => s.stickerId === sticker.telegram?.stickerId,
    );
    const moved = order[index];
    if (!moved?.fileId)
      throw Error("Missing Telegram sticker identity during reorder.");
    if (index === position) continue;
    await options.review?.beforeWrite();
    await options.auth.tdlibService.setStickerPositionInSet({
      fileId: moved.fileId,
      position,
    });
    order.splice(index, 1);
    order.splice(position, 0, moved);
    for (const item of items) {
      if (item.telegram)
        item.telegram.position = order.findIndex(
          (s) => s.stickerId === item.telegram?.stickerId,
        );
    }
    await checkpoint();
  }
}
