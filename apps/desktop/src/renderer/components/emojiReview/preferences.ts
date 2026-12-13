import {
  emojiHistorySchema,
  packAliasesSchema,
  type StickerItem,
} from "@sticker-smith/shared";
import { filenameWords } from "./suggestions";

const historyKey = "emoji-review.history.v1";
const aliasKey = (packId: string) => `emoji-review.aliases.v1.${packId}`;

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

export function readHistory() {
  return (
    emojiHistorySchema.safeParse(read(historyKey)).data ?? {
      enabled: false,
      examples: [],
    }
  );
}

export function readAliases(packId: string) {
  return packAliasesSchema.safeParse(read(aliasKey(packId))).data ?? [];
}

export function storeHistory(history: ReturnType<typeof readHistory>) {
  localStorage.setItem(historyKey, JSON.stringify(history));
}

export function storeAliases(
  packId: string,
  aliases: ReturnType<typeof readAliases>,
) {
  localStorage.setItem(aliasKey(packId), JSON.stringify(aliases));
}

// Called only after the pack write succeeds. A correction replaces the old vote.
export function rememberChoices(stickers: StickerItem[], ids: string[]) {
  const history = readHistory();
  if (!history.enabled) return;
  const edited = new Set(ids);
  const examples = history.examples.filter(
    (item) => !edited.has(item.stickerId),
  );
  for (const { id, originalFileName, emojiList } of stickers) {
    if (!edited.has(id) || !emojiList.length) continue;
    const words = filenameWords(originalFileName);
    if (words.length)
      examples.push({ stickerId: id, words, emojis: emojiList });
  }
  try {
    storeHistory({ enabled: true, examples: examples.slice(-500) });
  } catch {
    // Storage may be unavailable. The creator's tags are already saved.
  }
}
