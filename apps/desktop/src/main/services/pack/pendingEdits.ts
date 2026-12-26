import { hashEmojiList, type StickerPackRecord } from "@sticker-smith/shared";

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
