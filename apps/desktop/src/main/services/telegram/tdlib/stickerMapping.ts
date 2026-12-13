import type { TelegramRemoteSticker, TelegramRemoteStickerSet } from "./types";
import { mapFile } from "./files";
import { asNumber, asPresentString, getObjectValue } from "./values";

function mapStickerFormat(format: any) {
  switch (format?._) {
    case "stickerFormatWebm":
      return "video" as const;
    case "stickerFormatTgs":
      return "animated" as const;
    case "stickerFormatWebp":
      return "static" as const;
    default:
      return "unknown" as const;
  }
}

function listStickers(set: any) {
  return Array.isArray(set?.stickers) ? set.stickers : [];
}

function getStickerSetFormat(
  stickerFormats: Array<TelegramRemoteSticker["format"]>,
): TelegramRemoteStickerSet["format"] {
  const uniqueFormats = new Set(stickerFormats);

  if (uniqueFormats.size === 1) {
    return stickerFormats[0] ?? "unknown";
  }

  return uniqueFormats.size > 1 ? "mixed" : "unknown";
}

function mapStickerEmojiList(emoji: unknown) {
  if (Array.isArray(emoji))
    return emoji.filter(
      (entry): entry is string => typeof entry === "string" && entry.length > 0,
    );
  if (typeof emoji !== "string" || emoji.length === 0) return [];
  return emoji.trim().split(/\s+/);
}

function mapSticker(
  sticker: unknown,
  index: number,
  emojis: unknown,
): TelegramRemoteSticker {
  const file = getObjectValue(sticker, "sticker");
  const remote = getObjectValue(file, "remote");

  return {
    stickerId: String(
      getObjectValue(sticker, "id") ??
        getObjectValue(remote, "unique_id") ??
        getObjectValue(remote, "id") ??
        "",
    ),
    fileId: getObjectValue(remote, "id") ?? null,
    fileUniqueId: getObjectValue(remote, "unique_id") ?? null,
    numericFileId: asNumber(getObjectValue(file, "id")),
    position: index,
    emojiList: mapStickerEmojiList(
      Array.isArray(emojis) && emojis.length
        ? emojis
        : getObjectValue(sticker, "emoji"),
    ),
    format: mapStickerFormat(getObjectValue(sticker, "format")),
  };
}

function getStickerSetThumbnail(set: any) {
  const thumbnail = getObjectValue(set, "thumbnail");
  return {
    stickerId: asPresentString(getObjectValue(getObjectValue(thumbnail, "sticker"), "id")),
    file: getObjectValue(thumbnail, "file"),
  };
}

export function mapStickerSet(set: any): TelegramRemoteStickerSet {
  const stickers = listStickers(set);
  const stickerFormats = stickers.map((sticker: any) =>
    mapStickerFormat(sticker.format),
  );
  const thumbnail = getStickerSetThumbnail(set);

  return {
    stickerSetId: String(getObjectValue(set, "id") ?? ""),
    shortName: String(getObjectValue(set, "name") ?? ""),
    title: String(getObjectValue(set, "title") ?? ""),
    format: getStickerSetFormat(stickerFormats),
    thumbnailStickerId: thumbnail.stickerId,
    thumbnailFile: thumbnail.file ? mapFile(thumbnail.file) : null,
    stickers: stickers.map((item: unknown, index: number) =>
      mapSticker(item, index, set?.emojis?.[index]?.emojis),
    ),
  };
}
