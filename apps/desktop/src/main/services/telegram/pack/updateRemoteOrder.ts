import type {
  TelegramPackMutationServiceOptions,
  PackSticker,
} from "./mutationTypes";
import type {
  TelegramRemoteStickerSet,
  TelegramTdlibService,
} from "../tdlib/service";

function singleLaterMove(
  order: TelegramRemoteStickerSet["stickers"],
  items: Pick<PackSticker, "telegram">[],
) {
  if (order.length !== items.length) return;
  const ids = order.map((s) => s.stickerId);
  const desired = items.map((s) => s.telegram?.stickerId);
  const from = ids.findIndex((id, i) => id !== desired[i]);
  if (from < 0) return;
  const moved = ids[from];
  const to = desired.indexOf(moved);
  if (to < from + 2) return;
  if (
    order.some((s) => !s.stickerId?.trim() || !s.fileId?.trim()) ||
    new Set(ids).size !== ids.length ||
    new Set(order.map((s) => s.fileId)).size !== order.length
  )
    return;

  ids.splice(from, 1);
  ids.splice(to, 0, moved);
  if (ids.every((id, i) => id === desired[i])) return { from, to };
}

export async function reorderRemoteStickers(
  options: {
    auth: {
      tdlibService: Pick<TelegramTdlibService, "setStickerPositionInSet">;
    };
    review?: Pick<
      NonNullable<TelegramPackMutationServiceOptions["review"]>,
      "beforeWrite"
    >;
  },
  remoteSet: TelegramRemoteStickerSet,
  items: Pick<PackSticker, "telegram">[],
  checkpoint: () => Promise<void>,
) {
  const order = remoteSet.stickers.slice();
  async function move(index: number, position: number) {
    const moved = order[index];
    if (!moved?.fileId)
      throw Error("Missing Telegram sticker identity during reorder.");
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

  const single = singleLaterMove(order, items);
  if (single) return move(single.from, single.to);
  for (const [position, sticker] of items.entries()) {
    const index = order.findIndex(
      (s) => s.stickerId === sticker.telegram?.stickerId,
    );
    if (index === position && order[index]?.fileId) continue;
    await move(index, position);
  }
}
