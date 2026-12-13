import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  emojiSchema,
  fillEmptyEmojisSchema,
  type StickerItem,
  type FillEmptyEmojisInput,
} from "@sticker-smith/shared";
import prompts from "../../../scripts/tinyclip/prompts.json";
import EmojiReviewDialog from "../src/renderer/components/emojiReview/EmojiReviewDialog";
import { studyRanker } from "../src/renderer/components/emojiReview/study";
import { createRanker } from "../src/renderer/components/emojiReview/suggestions";
import {
  readHistory,
  storeHistory,
  readAliases,
  storeAliases,
  rememberChoices,
} from "../src/renderer/components/emojiReview/preferences";

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function sticker(id: string, emojiList: string[] = []): StickerItem {
  return {
    id,
    emojiList,
    originalFileName: id + "-01.mp4",
    packId: "pack",
    order: 0,
    relativePath: "generated.webm",
    absolutePath: "/tmp/generated.webm",
    sizeBytes: 20,
    sha256: null,
    importedAt: "",
    updatedAt: "",
  };
}

it("ranks whole words, pack aliases and actual emoji, with no guess for a generated name", () => {
  storeAliases("pack", [{ word: "happy", emoji: "🥳" }]);
  const rank = createRanker(readAliases("pack"), readHistory());
  const matches = rank("👩🏽‍💻_happyHappy-42_banana-heart-love.MP4");
  expect(matches.map((item) => item.emoji)).toEqual(["👩🏽‍💻", "🥳", "❤️"]);
  expect(
    matches.every((item) => emojiSchema.safeParse(item.emoji).success),
  ).toBe(true);
  expect(rank("banana.png")[0].emoji).toBe("🍌");
  expect(rank("IMG_0153.webm")).toEqual([]);
  expect(rank("catastrophe.webm")).toEqual([]);
  expect(rank(null)).toEqual([]);
  expect(
    createRanker(readAliases("other"), readHistory())("HAPPY.png")[0].emoji,
  ).toBe("😄");
});

it("learns only while enabled and replaces or removes a corrected vote", () => {
  function tag(...emojis: string[]) {
    rememberChoices([sticker("웃음", emojis)], ["웃음"]);
    return createRanker(
      [],
      readHistory(),
    )("웃음_02.mp4").map((item) => item.emoji);
  }
  expect(tag("🤭")).toEqual([]);
  storeHistory({ enabled: true, examples: [] });
  expect(tag("🤭")).toEqual(["🤭"]);
  expect(tag("😂")).toEqual(["😂"]);
  storeHistory({ ...readHistory(), enabled: false });
  expect(tag("🤭")).toEqual([]);
  expect(readHistory().examples[0].emojis).toEqual(["😂"]);
  storeHistory({ ...readHistory(), enabled: true });
  expect(tag()).toEqual([]);
});

it("rejects invalid or empty assignments at the bridge", () => {
  for (const emojis of [[], ["fake"], Array(21).fill("😄")]) {
    expect(
      fillEmptyEmojisSchema.safeParse({
        packId: "pack",
        assignments: [{ stickerId: "a", emojis }],
      }).success,
    ).toBe(false);
  }
});

function review() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const stickers = [
    sticker("happy"),
    sticker("angry"),
    sticker("wave"),
    sticker("love"),
    sticker("manual", ["👍"]),
  ];
  const fillEmptyEmojis = vi.fn(({ assignments }: FillEmptyEmojisInput) =>
    Promise.resolve({
      stickers: stickers.map((item) => ({
        ...item,
        emojiList:
          assignments.find((a) => a.stickerId === item.id)?.emojis ??
          item.emojiList,
      })),
    }),
  );
  vi.stubGlobal("stickerSmith", { stickers: { fillEmptyEmojis } });
  const root = createRoot(document.createElement("div"));
  const onClose = vi.fn();
  const refreshDetails = vi.fn(async () => undefined);
  act(() =>
    root.render(
      <EmojiReviewDialog
        packId="pack"
        stickers={stickers}
        onClose={onClose}
        refreshDetails={refreshDetails}
      />,
    ),
  );
  const click = async (name: string) => {
    const button = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith(name),
    );
    expect(button, name).toBeDefined();
    await act(async () => button!.click());
  };
  return {
    fillEmptyEmojis,
    click,
    onClose,
    refreshDetails,
    unmount: () => act(() => root.unmount()),
  };
}

it("accepts and advances, excludes skips and existing tags, undoes a whole fill and learns only saved individual choices", async () => {
  const { click, fillEmptyEmojis, onClose, unmount } = review();
  try {
    act(() =>
      document
        .querySelector<HTMLInputElement>('input[type="checkbox"]')!
        .click(),
    );
    await click("😄");
    expect(document.querySelector("select")?.value).toBe("angry");
    await click("Skip");
    await click("Fill empty only (2)");
    await click("Undo");
    expect(document.querySelector("select")?.value).toBe("wave");
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      "1 to save",
    );
    await click("Fill empty only (2)");
    expect(fillEmptyEmojis).not.toHaveBeenCalled();
    expect(readHistory().examples).toEqual([]);
    await click("Save (3)");
    expect(fillEmptyEmojis).toHaveBeenCalledWith({
      packId: "pack",
      assignments: [
        { stickerId: "happy", emojis: ["😄"] },
        { stickerId: "wave", emojis: ["👋"] },
        { stickerId: "love", emojis: ["❤️"] },
      ],
    });
    expect(onClose).toHaveBeenCalledOnce();
    expect(readHistory().examples.map((item) => item.stickerId)).toEqual([
      "happy",
    ]);
  } finally {
    unmount();
  }
});

it("clears history without touching aliases and keeps a failed save undoable", async () => {
  storeAliases("pack", [{ word: "happy", emoji: "🎈" }]);
  storeHistory({
    enabled: true,
    examples: [{ words: ["happy"], stickerId: "id", emojis: ["🎉"] }],
  });
  const { click, fillEmptyEmojis, onClose, unmount } = review();
  try {
    await click("Clear history");
    expect(readHistory().examples).toEqual([]);
    expect(readAliases("pack")).toHaveLength(1);
    await click("🎈");
    fillEmptyEmojis.mockRejectedValueOnce(Error("Disk full"));
    await click("Save (1)");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Disk full",
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(readHistory().examples).toEqual([]);
    await click("Undo");
    expect(document.querySelector("select")?.value).toBe("happy");
    await click("Close");
    expect(fillEmptyEmojis).toHaveBeenCalledOnce();
  } finally {
    unmount();
  }
});

it("uses the same review flow with suggestions hidden or spare slots filled from local frames", () => {
  const rank = createRanker([], readHistory());
  const evaluate = (input?: string) =>
    studyRanker(rank, input)("happy.png", "webm/id.webm").map(
      (item) => item.emoji,
    );
  expect(evaluate("manual")).toEqual([]);
  expect(evaluate()).toEqual(["😄"]);
  expect(evaluate('{"other.webm":["🍌"]}')).toEqual(evaluate());
  expect(evaluate('{"id.webm":["😄","🍌","🍕","🎂"]}')).toEqual([
    "😄",
    "🍌",
    "🍕",
  ]);
});

it("lets the creator revisit a bulk choice and exclude it from the batch", async () => {
  const { click, fillEmptyEmojis, unmount } = review();
  try {
    await click("Fill empty only (4)");
    const select = document.querySelector("select")!;
    act(() => {
      select.value = "wave";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("Skip");
    await click("Save (3)");
    expect(
      fillEmptyEmojis.mock.calls[0][0].assignments.map(
        (item) => item.stickerId,
      ),
    ).toEqual(["happy", "angry", "love"]);
  } finally {
    unmount();
  }
});

it("displays TinyCLIP candidates separately and stages only the selected emoji", async () => {
  vi.stubEnv(
    "VITE_EMOJI_STUDY",
    JSON.stringify({ tinyclip: { "generated.webm": ["😄", "😉", "😊"] } }),
  );
  const { click, fillEmptyEmojis, unmount } = review();
  try {
    const buttons = [...document.querySelectorAll("button")].map(
      (button) => button.textContent,
    );
    expect(buttons.filter((text) => text?.includes("TinyCLIP"))).toEqual([
      "😉TinyCLIP",
      "😊TinyCLIP",
    ]);
    expect(buttons).toContain("😄Filename");
    await click("😉");
    expect(fillEmptyEmojis).not.toHaveBeenCalled();
    await click("Save (1)");
    expect(fillEmptyEmojis).toHaveBeenCalledWith({
      packId: "pack",
      assignments: [{ stickerId: "happy", emojis: ["😉"] }],
    });
  } finally {
    unmount();
  }
});

it("keeps the baseline for missing or invalid TinyCLIP results", () => {
  const rank = createRanker([], readHistory());
  for (const input of [
    '{"tinyclip":{"id.webm":["bogus"]}}',
    '{"tinyclip":{}}',
    "not-json",
  ]) {
    expect(studyRanker(rank, input)("wave.png", "id.webm")).toEqual(
      rank("wave.png"),
    );
  }
});

it("uses Telegram-compatible emoji for every TinyCLIP description", () => {
  for (const emoji of Object.keys(prompts)) {
    expect(emojiSchema.safeParse(emoji).success, emoji).toBe(true);
  }
});
