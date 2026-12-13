import type { StickerItem } from "@sticker-smith/shared";

export function canSharePreview(item: StickerItem) {
  return (
    !item.emojiList.length &&
    !!item.sha256 &&
    (!item.downloadState || item.downloadState === "ready")
  );
}

export function emojiRequest(packId: string, ids?: string[]) {
  const scope = ids
    ? `Only consider these sticker IDs: ${JSON.stringify(ids)}.`
    : "Consider untagged, ready stickers.";
  return `Use Sticker Smith MCP to inspect project ${JSON.stringify(packId)}. ${scope} Call preview_stickers in batches of up to six. Match the expression, action or reaction to up to three ranked emoji per sticker. Skip uncertain matches. Use suggest_emojis with the current revision and a new requestId per batch. Leave all saved tags and draft data untouched. Do not call set_emojis or prepare_release.`;
}
