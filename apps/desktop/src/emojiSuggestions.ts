import {
  unicodeEmojiCatalog,
  emojiSchema,
  type emojiHistorySchema,
  type packAliasesSchema,
} from "@sticker-smith/shared";

const common = new Set([
  "a",
  "and",
  "the",
  "of",
  "with",
  "in",
  "on",
  "to",
  "for",
  "face",
  "sticker",
  "img",
  "video",
  "copy",
]);

export function wordsIn(text: string) {
  const words =
    text
      .normalize("NFKC")
      .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
      .toLowerCase()
      .match(/\p{L}[\p{L}\p{M}]*/gu) ?? [];
  return [
    ...new Set(words.filter((word) => word.length <= 64 && !common.has(word))),
  ];
}

function stem(name: string | null) {
  return (name ?? "")
    .split(/[\\/]/)
    .at(-1)!
    .replace(/\.[^.]+$/, "");
}

export function filenameWords(name: string | null) {
  return wordsIn(stem(name)).slice(0, 12);
}

const inlineEmoji = new RegExp("\\p{RGI_Emoji}", "gv");

const reactions = new Map(
  Object.entries({
    lol: "😂",
    laugh: "😂",
    laughing: "🤣",
    haha: "😆",
    happy: "😄",
    smile: "😊",
    sad: "😢",
    cry: "😭",
    sob: "😭",
    angry: "😠",
    mad: "😡",
    rage: "🤬",
    love: "❤️",
    heart: "❤️",
    kiss: "😘",
    wow: "😮",
    shocked: "😱",
    hi: "👋",
    hello: "👋",
    bye: "👋",
    wave: "👋",
    thanks: "🙏",
    yes: "👍",
    no: "👎",
    ok: "👌",
    clap: "👏",
    sleep: "😴",
    sleepy: "😪",
    party: "🥳",
    cool: "😎",
  }),
);

function indexCatalog() {
  const catalog = new Map<string, string[]>();
  for (const { name, emoji } of unicodeEmojiCatalog) {
    const words = wordsIn(name);
    for (const word of words) {
      const matches = catalog.get(word) ?? [];
      if (words.length === 1) matches.unshift(emoji);
      else matches.push(emoji);
      catalog.set(word, matches);
    }
  }

  return catalog;
}

let catalog: ReturnType<typeof indexCatalog> | undefined;

export function createRanker(
  aliases: ReturnType<typeof packAliasesSchema.parse>,
  history: ReturnType<typeof emojiHistorySchema.parse>,
) {
  const names = (catalog ??= indexCatalog());
  const pack = new Map(aliases.map(({ word, emoji }) => [word, emoji]));
  const learned = new Map<string, Map<string, number>>();
  if (history.enabled) {
    for (const { words, emojis } of history.examples) {
      for (const word of words) {
        const counts = learned.get(word) ?? new Map<string, number>();
        for (const emoji of emojis)
          counts.set(emoji, (counts.get(emoji) ?? 0) + 1);
        learned.set(word, counts);
      }
    }
  }

  return (name: string | null) => {
    const candidates = new Map<
      string,
      { emoji: string; reason: string; score: number }
    >();
    function add(emoji: string | undefined, reason: string, score: number) {
      if (emoji && score > (candidates.get(emoji)?.score ?? 0)) {
        candidates.set(emoji, { emoji, reason, score });
      }
    }
    for (const emoji of stem(name).match(inlineEmoji) ?? []) {
      if (emojiSchema.safeParse(emoji).success) add(emoji, "In filename", 100);
    }
    for (const word of filenameWords(name)) {
      const alias = pack.get(word);
      if (alias) {
        add(alias, "Pack alias", 90);
        continue;
      }
      for (const [emoji, count] of learned.get(word) ?? []) {
        add(emoji, "Local history", 60 + Math.min(20, count));
      }
      add(reactions.get(word), "Filename", 50);
      names
        .get(word)
        ?.slice(0, 3)
        .forEach((emoji, index) => add(emoji, "Filename", 40 - index));
    }
    return [...candidates.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
  };
}

// Keep explicit filename emoji and creator aliases ahead of all inferred tags.
export function mergeSuggestions(
  baseline: ReturnType<ReturnType<typeof createRanker>>,
  agent: string[] | undefined,
  visual: string[] | undefined,
  learned: boolean,
  frequent: string[],
) {
  const choices = [...baseline];
  function add(emojis: string[] | undefined, reason: string, score: number) {
    for (const emoji of emojis ?? []) choices.push({ emoji, reason, score });
  }
  add(agent, "Agent", 85);
  add(visual, learned ? "Pack vision" : "Local vision", 45);
  if (!visual) add(frequent, "Often used", 20);
  const seen = new Set<string>();
  return choices
    .sort((a, b) => b.score - a.score)
    .filter(({ emoji }) => {
      const key = emoji.replace(/[\ufe0e\ufe0f]/gu, "");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3);
}

export function packFavorites(examples: { emojis: string[] }[]) {
  const counts = new Map<string, number>();
  for (const { emojis } of examples) {
    for (const emoji of new Set(emojis))
      counts.set(emoji, (counts.get(emoji) ?? 0) + 1);
  }
  return [...counts]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([emoji]) => emoji);
}

export function rankedEmoji(emojis: string[], limit: number) {
  const ranked = new Map<string, string>();
  for (const emoji of emojis) {
    const key = emoji.replace(/[\ufe0e\ufe0f]/gu, "");
    if (!ranked.has(key)) ranked.set(key, emoji);
  }
  return [...ranked.values()].slice(0, limit);
}
