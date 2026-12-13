import {
  emojiHistorySchema,
  packAliasesSchema,
  packLearningSchema,
  type StickerItem,
} from "@sticker-smith/shared";
import { filenameWords } from "../../../emojiSuggestions";

const manualKey = "emoji-review.manual.v1";

export function prefersManualReview() {
  return read(manualKey) === true;
}

export function preferManualReview(manual: boolean) {
  try {
    localStorage.setItem(manualKey, JSON.stringify(manual));
  } catch {
    // The current review still honors the choice without persistence.
  }
}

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

const learningKey = (packId: string) => `emoji-review.pack.v1.${packId}`;

export function readLearning(packId: string) {
  return (
    packLearningSchema.safeParse(read(learningKey(packId))).data ?? {
      enabled: false,
      examples: [],
    }
  );
}

export function storeLearning(
  packId: string,
  learning: ReturnType<typeof readLearning>,
) {
  localStorage.setItem(learningKey(packId), JSON.stringify(learning));
}

export function currentExamples(
  learning: ReturnType<typeof readLearning>,
  stickers: StickerItem[],
) {
  if (!learning.enabled) return [];
  const tags = new Map(stickers.map((s) => [s.id, s.emojiList]));
  return learning.examples.filter(({ stickerId, emojis }) => {
    const saved = tags.get(stickerId);
    return (
      saved?.length === emojis.length && saved.every((e, i) => emojis[i] === e)
    );
  });
}

function rememberPackChoices(stickers: StickerItem[], edited: Set<string>) {
  const packId = stickers[0]?.packId;
  if (!packId || !edited.size) return;
  const learning = readLearning(packId);
  if (!learning.enabled) return;
  const examples = currentExamples(learning, stickers).filter(
    (e) => !edited.has(e.stickerId),
  );
  for (const item of stickers) {
    if (edited.has(item.id) && item.emojiList.length) {
      examples.push({ stickerId: item.id, emojis: item.emojiList });
    }
  }
  storeLearning(packId, { enabled: true, examples: examples.slice(-50) });
}

// Called only after the pack write succeeds. A correction replaces the old vote.
export function rememberChoices(stickers: StickerItem[], ids: string[]) {
  const edited = new Set(ids);
  try {
    rememberPackChoices(stickers, edited);
  } catch {
    // Local preference storage must never undo a successful pack write.
  }
  const history = readHistory();
  if (!history.enabled) return;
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
