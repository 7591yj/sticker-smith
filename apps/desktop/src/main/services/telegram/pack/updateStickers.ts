import {
  hashEmojiList,
  telegramRequiredEmojiListSchema,
  type StickerPackDetails,
} from "@sticker-smith/shared";
import { validatePackFiles } from "../../converter/validate";
import type { TelegramRemoteStickerSet } from "../tdlib/service";

export function getPackStickers(details: StickerPackDetails) {
  return details.stickers
    .filter((item) => item.id !== details.pack.iconStickerId || item.telegram)
    .sort((a, b) => a.order - b.order);
}
export function getIconSticker(details: StickerPackDetails) {
  return details.stickers.find(
    (item) => item.id === details.pack.iconStickerId && !item.telegram,
  );
}

export async function validateTelegramPackStickers(
  details: StickerPackDetails,
  title: string,
) {
  const items = getPackStickers(details);
  if (details.stickers.some((s) => s.pendingIcon))
    throw Error("Finish repairing the cover before uploading.");
  if (!items.length || items.length > 120)
    throw Error("Choose between 1 and 120 stickers.");
  if (!title.trim() || [...title].length > 64)
    throw Error("Use a title with 1 to 64 characters.");
  if (
    details.pack.iconStickerId &&
    !details.stickers.some((item) => item.id === details.pack.iconStickerId)
  )
    throw Error("Choose the missing cover again.");
  for (const item of items) {
    if (!telegramRequiredEmojiListSchema.safeParse(item.emojiList).success)
      throw Error(
        `Choose valid emoji for ${item.originalFileName ?? item.relativePath} before upload.`,
      );
  }
  await validatePackFiles(details);
  return items;
}

export function assertRemoteBaseline(
  details: StickerPackDetails,
  remote: TelegramRemoteStickerSet,
) {
  const { telegram } = details.pack;
  const name = details.pack.telegramTitle ?? details.pack.name;
  const conflict = Error(
    "Telegram changed since the last sync. Local edits were kept. Compare the pack with Telegram before retrying.",
  );
  if (
    !telegram ||
    remote.stickerSetId !== telegram.stickerSetId ||
    remote.format !== "video" ||
    !remote.shortName ||
    (telegram.shortName && remote.shortName !== telegram.shortName) ||
    (remote.title !== name && remote.title !== telegram.baselineTitle)
  )
    throw conflict;
  const desired = getPackStickers(details).flatMap((item) =>
    item.telegram
      ? [{ ...item.telegram, desired: hashEmojiList(item.emojiList) }]
      : [],
  );
  const targets = new Map(
    desired.map((item) => [item.stickerId, item.desired]),
  );
  const pending = telegram.pendingRemovals ?? [];
  const known = [...desired, ...pending];
  const byId = new Map(known.map((item) => [item.stickerId, item]));
  if (
    byId.size !== known.length ||
    new Set(remote.stickers.map((item) => item.stickerId)).size !==
      remote.stickers.length
  )
    throw conflict;
  for (const item of remote.stickers) {
    const saved = byId.get(item.stickerId);
    if (
      !saved ||
      !item.fileId ||
      (saved.fileUniqueId
        ? saved.fileUniqueId !== item.fileUniqueId
        : saved.fileId !== item.fileId)
    )
      throw conflict;
    const tags = hashEmojiList(item.emojiList);
    if (
      tags !== saved.baselineEmojiHash &&
      tags !== targets.get(item.stickerId)
    )
      throw conflict;
  }
  const retained = remote.stickers.filter((item) =>
    targets.has(item.stickerId),
  );
  if (retained.length !== desired.length) throw conflict;
  const original = desired.slice().sort((a, b) => a.position - b.position);
  const matches = (order: typeof desired) =>
    retained.every((item, i) => item.stickerId === order[i]?.stickerId);
  if (!matches(original) && !matches(desired)) throw conflict;
}

export function verifyRemoteContents(
  details: StickerPackDetails,
  remote: TelegramRemoteStickerSet,
  title: string,
  shortName: string,
) {
  const items = getPackStickers(details);
  if (
    remote.shortName !== shortName ||
    remote.title !== title ||
    remote.format !== "video" ||
    remote.stickers.length !== items.length ||
    items.some((item, index) => {
      const server = remote.stickers[index];
      return (
        !server ||
        (item.telegram && server.stickerId !== item.telegram.stickerId) ||
        hashEmojiList(item.emojiList) !== hashEmojiList(server.emojiList)
      );
    })
  )
    throw Error(
      "Telegram did not confirm the expected pack, order and emoji. The draft has been kept.",
    );
}
