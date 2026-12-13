import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  emojiSchema,
  fillEmptyEmojisSchema,
  type StickerItem,
  type StickerSmithApi,
  type ReviewConnection,
  type ReviewApi,
  shareSchema,
  type FillEmptyEmojisInput,
} from "@sticker-smith/shared";
import prompts from "../../../scripts/tinyclip/prompts.json";
import { StickerList } from "../src/renderer/components/StickerList";
import EmojiReviewDialog from "../src/renderer/components/emojiReview/EmojiReviewDialog";
import { studyRanker } from "../src/renderer/components/emojiReview/study";
import {
  createRanker,
  packFavorites,
  mergeSuggestions,
} from "../src/emojiSuggestions";
import {
  readHistory,
  readLearning,
  storeLearning,
  currentExamples,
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
    sha256: "fixture",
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

function review({
  personalize = vi
    .fn<StickerSmithApi["stickers"]["personalize"]>()
    .mockResolvedValue(null),
  agent,
  selectedIds,
  tagged = false,
}: {
  tagged?: boolean;
  selectedIds?: string[];
  personalize?: StickerSmithApi["stickers"]["personalize"];
  agent?: Pick<ReviewApi, "state" | "subscribe" | "setAccess">;
} = {}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const stickers = [
    sticker("happy"),
    sticker("angry"),
    sticker("wave"),
    sticker("love"),
    sticker("manual", ["👍"]),
  ];
  if (tagged) for (const item of stickers) item.emojiList = ["👍"];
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
  vi.stubGlobal("stickerSmith", {
    stickers: { fillEmptyEmojis, personalize },
    review: agent,
  });
  const root = createRoot(document.createElement("div"));
  const onClose = vi.fn();
  const refreshDetails = vi.fn(async () => undefined);
  act(() =>
    root.render(
      <EmojiReviewDialog
        packId="pack"
        revision="current"
        selectedIds={selectedIds}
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

it("shows a compact completion view without empty review actions", async () => {
  const { click, unmount, onClose } = review({ tagged: true });
  try {
    expect(document.body.textContent).toContain("All 5 stickers have emoji");
    expect(document.body.textContent).not.toMatch(
      /Agent-assisted|Undo|Save \(0\)|0 left/,
    );
    await click("Done");
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    unmount();
  }
});

it("accepts and advances, excludes skips and existing tags, undoes a whole fill and learns only saved individual choices", async () => {
  const { click, fillEmptyEmojis, onClose, unmount } = review();
  try {
    act(() =>
      document
        .querySelector<HTMLInputElement>('input[type="checkbox"]')!
        .click(),
    );
    await click("😄");
    expect(
      document.querySelector<HTMLButtonElement>(
        '[role="option"][aria-selected="true"]',
      )?.value,
    ).toBe("angry");
    await click("Skip");
    await click("Fill empty only (2)");
    await click("Undo");
    expect(
      document.querySelector<HTMLButtonElement>(
        '[role="option"][aria-selected="true"]',
      )?.value,
    ).toBe("wave");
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
    expect(
      document.querySelector<HTMLButtonElement>(
        '[role="option"][aria-selected="true"]',
      )?.value,
    ).toBe("happy");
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
    act(() =>
      document
        .querySelector<HTMLButtonElement>('[role="option"][value="wave"]')!
        .click(),
    );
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

it("keeps numeric names and multi-emoji votes pack-local, replacing corrections and excluding stale tags", () => {
  const save = (emojis: string[]) => {
    const stickers = [sticker("001", emojis), sticker("002", ["🥰"])];
    rememberChoices(stickers, ["001", "002"]);
    return currentExamples(readLearning("pack"), stickers);
  };
  expect(save(["🥰"])).toEqual([]);
  storeLearning("pack", { enabled: true, examples: [] });
  expect(packFavorites(save(["🥰", "😍"]))).toEqual(["🥰"]);
  expect(packFavorites(save(["👀"]))).toEqual([]);
  expect(readLearning("pack").examples).toHaveLength(2);
  expect(readLearning("other").examples).toEqual([]);
  expect(readHistory().examples).toEqual([]);
  storeLearning("pack", { ...readLearning("pack"), enabled: false });
  expect(save(["👋"])).toEqual([]);
  storeLearning("pack", { ...readLearning("pack"), enabled: true });
  expect(
    currentExamples(readLearning("pack"), [sticker("001", ["👋"])]),
  ).toEqual([]);
  expect(save([])).toEqual([{ stickerId: "002", emojis: ["🥰"] }]);
});

it("preserves explicit names and pack aliases and deduplicates presentation variants", () => {
  const rank = createRanker([{ word: "party", emoji: "🎉" }], readHistory());
  const suggestions = mergeSuggestions(
    rank("❤️_party.png"),
    ["❤", "👀"],
    ["👀", "😂"],
    true,
    [],
  );
  expect(suggestions.map((s) => s.emoji)).toEqual(["❤️", "🎉", "👀"]);
  expect(
    mergeSuggestions([], undefined, undefined, false, ["👋"])[0].reason,
  ).toBe("Often used");
});

it("trains only after successful individual saves and leaves skipped, bulk and undone picks out", async () => {
  const personalize = vi
    .fn<StickerSmithApi["stickers"]["personalize"]>()
    .mockResolvedValue(null);
  const { click, fillEmptyEmojis, unmount } = review({ personalize });
  try {
    expect(personalize).toHaveBeenCalledExactlyOnceWith({
      packId: "pack",
      examples: [],
      targetIds: ["happy", "angry", "wave", "love"],
    });
    await act(async () =>
      document
        .querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]
        .click(),
    );
    expect(personalize).toHaveBeenCalledWith({
      packId: "pack",
      examples: [],
      targetIds: ["happy", "angry", "wave", "love"],
    });
    await click("😄");
    await click("Undo");
    await click("Skip");
    await click("😠");
    await click("Fill empty only (2)");
    fillEmptyEmojis.mockRejectedValueOnce(Error("cannot save"));
    await click("Save (3)");
    expect(readLearning("pack").examples).toEqual([]);
    await click("Save (3)");
    expect(readLearning("pack").examples).toEqual([
      { stickerId: "angry", emojis: ["😠"] },
    ]);
  } finally {
    unmount();
  }
});

it("cancels stale training on reset and ignores late results on disable", async () => {
  const pending =
    Promise.withResolvers<
      Awaited<ReturnType<StickerSmithApi["stickers"]["personalize"]>>
    >();
  const personalize = vi
    .fn<StickerSmithApi["stickers"]["personalize"]>()
    .mockResolvedValue(null)
    .mockImplementationOnce(() => pending.promise);
  storeLearning("pack", {
    enabled: true,
    examples: [{ stickerId: "manual", emojis: ["👍"] }],
  });
  storeAliases("pack", [{ word: "happy", emoji: "🎈" }]);
  const { click, unmount } = review({ personalize });
  try {
    expect(personalize.mock.calls[0][0]?.examples).toEqual([
      { stickerId: "manual", emojis: ["👍"] },
    ]);
    await click("Reset pack learning");
    expect(readLearning("pack").examples).toEqual([]);
    expect(personalize).toHaveBeenCalledWith(null);
    expect(readAliases("pack")).toHaveLength(1);
    await act(async () =>
      document
        .querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]
        .click(),
    );
    await act(async () =>
      pending.resolve({
        learned: 1,
        predictions: [{ stickerId: "happy", emojis: ["🍌"] }],
      }),
    );
    expect(document.body.textContent).not.toContain("Pack vision");
    expect(readLearning("pack").enabled).toBe(false);
  } finally {
    unmount();
  }
});

it("keeps saved decisions separate from arriving pack and agent suggestions and drops revoked proposals", async () => {
  let notify = () => {};
  let connection: ReviewConnection | null = {
    client: "demo",
    connectionId: "id",
    attached: true,
    plans: [],
    grants: [{ packId: "pack", access: "suggest" }],
    emojiSuggestions: [
      {
        packId: "pack",
        revision: "old",
        suggestions: [{ stickerId: "angry", emojis: ["🥳"] }],
      },
      {
        packId: "pack",
        revision: "current",
        suggestions: [{ stickerId: "angry", emojis: ["🍓"] }],
      },
    ],
  };
  storeLearning("pack", {
    enabled: true,
    examples: [{ stickerId: "manual", emojis: ["👍"] }],
  });
  const { click, fillEmptyEmojis, unmount } = review({
    agent: {
      setAccess: vi.fn(),
      state: async () => connection,
      subscribe: (fn) => {
        notify = fn;
        return () => {};
      },
    },
    personalize: async (input) =>
      input
        ? { learned: 1, predictions: [{ stickerId: "angry", emojis: ["🍌"] }] }
        : null,
  });
  try {
    await click("😄");
    expect(document.body.textContent).toContain("🍌Pack vision");
    expect(document.body.textContent).not.toContain("🍓Agent");
    await click("Agent-assisted");
    expect(document.body.textContent).toContain("🍓Agent");
    expect(document.body.textContent).not.toContain("🥳Agent");
    expect(fillEmptyEmojis).not.toHaveBeenCalled();
    connection = null;
    await act(async () => notify());
    expect(document.body.textContent).not.toContain("🍓Agent");
    await click("🍌");
    await click("Save (2)");
    expect(fillEmptyEmojis.mock.calls[0][0].assignments).toEqual([
      { stickerId: "happy", emojis: ["😄"] },
      { stickerId: "angry", emojis: ["🍌"] },
    ]);
  } finally {
    unmount();
  }
});

it("validates explicit selection grants without falling back to whole-pack access", () => {
  const share = {
    connectionId: crypto.randomUUID(),
    packId: "pack",
    access: "selected",
    revision: "current",
    stickerIds: ["one"],
  };
  expect(shareSchema.parse(share)).toEqual(share);
  for (const change of [
    { stickerIds: [] },
    { stickerIds: ["one", "one"] },
    { revision: "" },
    { fillLimit: 0 },
    { fillLimit: 4 },
    { access: "suggest" },
  ]) {
    expect(shareSchema.safeParse({ ...share, ...change }).success).toBe(false);
  }
});

it("manual pauses suggestions, cancels inference and suppresses learning at save", async () => {
  storeHistory({ enabled: true, examples: [] });
  storeLearning("pack", { enabled: true, examples: [] });
  const personalize = vi
    .fn<StickerSmithApi["stickers"]["personalize"]>()
    .mockResolvedValue(null);
  const { click, unmount } = review({ personalize });
  try {
    await click("😄");
    await click("Manual");
    expect(personalize).toHaveBeenLastCalledWith(null);
    expect(document.body.textContent).not.toContain("😠Filename");
    expect(document.body.textContent).not.toContain("Fill empty");
    expect(document.body.textContent).toContain("Choose emoji");
    await click("Save (1)");
    expect(readHistory().examples).toEqual([]);
    expect(readLearning("pack").examples).toEqual([]);
  } finally {
    unmount();
  }
});

function connected() {
  let changed = () => {};
  const connection: ReviewConnection = {
    client: "Test agent",
    connectionId: crypto.randomUUID(),
    attached: true,
    plans: [],
    grants: [],
  };
  const agent = {
    applySelection: vi.fn<ReviewApi["applySelection"]>(),
    state: async () => structuredClone(connection),
    subscribe: (listener: () => void) => {
      changed = listener;
      return () => {};
    },
    setAccess: vi.fn<ReviewApi["setAccess"]>(async (input) => {
      const { connectionId, ...grant } = shareSchema.parse(input);
      expect(connectionId).toBe(connection.connectionId);
      connection.grants = grant.access === "none" ? [] : [grant];
      if (grant.access === "none") connection.emojiSuggestions = [];
      changed();
    }),
  };
  return { agent, connection, changed: () => changed() };
}

it("requires explicit preview consent and keeps agent choices out of bulk fill", async () => {
  const { agent, connection, changed } = connected();
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal("navigator", { clipboard: { writeText }, userAgent: "test" });
  const { click, unmount, fillEmptyEmojis } = review({
    agent,
    selectedIds: ["angry", "happy", "manual"],
  });
  try {
    await act(async () => {});
    expect(agent.setAccess).not.toHaveBeenCalled();
    await click("Agent-assisted");
    expect(writeText).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Test agent");
    await click("Share 2 previews");
    expect(agent.setAccess).toHaveBeenCalledExactlyOnceWith({
      packId: "pack",
      access: "selected",
      stickerIds: ["happy", "angry"],
      connectionId: connection.connectionId,
      revision: "current",
    });
    expect(writeText.mock.calls[0][0]).toContain('["happy","angry"]');
    expect(writeText.mock.calls[0][0]).not.toContain("wave");
    connection.emojiSuggestions = [
      {
        packId: "pack",
        revision: "current",
        suggestions: [{ stickerId: "happy", emojis: ["🍓"] }],
      },
    ];
    await act(async () => changed());
    expect(document.body.textContent).toContain("🍓Agent");
    await click("Fill empty only (3)");
    expect(
      document.querySelector<HTMLButtonElement>(
        '[role="option"][aria-selected="true"]',
      )?.value,
    ).toBe("happy");
    await click("Undo");
    await click("🍓");
    await click("Local");
    expect(agent.setAccess).toHaveBeenLastCalledWith({
      packId: "pack",
      connectionId: connection.connectionId,
      access: "none",
    });
    expect(fillEmptyEmojis).not.toHaveBeenCalled();
    await click("Save (1)");
    expect(fillEmptyEmojis).toHaveBeenCalledWith({
      packId: "pack",
      assignments: [{ stickerId: "happy", emojis: ["🍓"] }],
    });
  } finally {
    unmount();
  }
});

it("sharing the current sticker ends on close even when the clipboard fails", async () => {
  const { agent, connection } = connected();
  const { click, unmount } = review({ agent });
  try {
    await click("Agent-assisted");
    expect(agent.setAccess).not.toHaveBeenCalled();
    await click("Share 1 preview");
    expect(connection.grants).toEqual([
      {
        packId: "pack",
        access: "selected",
        revision: "current",
        stickerIds: ["happy"],
      },
    ]);
    expect(document.body.textContent).toContain("Could not copy");
  } finally {
    unmount();
  }
  expect(connection.grants).toEqual([]);
});

it("remembers manual review without running the model, and never remembers agent mode", async () => {
  const personalize = vi
    .fn<StickerSmithApi["stickers"]["personalize"]>()
    .mockResolvedValue(null);
  const first = review({ personalize });
  await first.click("Manual");
  first.unmount();
  personalize.mockClear();
  const second = review({ personalize });
  expect(personalize).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain(
    "Suggestions and learning are paused",
  );
  await second.click("Local");
  await second.click("Agent-assisted");
  second.unmount();
  const next = review({ personalize });
  try {
    expect(document.querySelector('[aria-pressed="true"]')?.textContent).toBe(
      "Local",
    );
  } finally {
    next.unmount();
  }
});

it.each([1, 2, 3])(
  "auto-fills an approved selection with a limit of %i and returns to the gallery",
  async (limit) => {
    const { agent, connection, changed } = connected();
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", { clipboard: { writeText }, userAgent: "test" });
    const undoEmojiFill = vi.fn().mockResolvedValue({});
    const assignments = [
      { stickerId: "happy", emojis: ["🍓", "🍉", "🥭"].slice(0, limit) },
    ];
    agent.applySelection.mockResolvedValue({ packId: "pack", assignments });
    storeHistory({ enabled: true, examples: [] });
    storeLearning("pack", { enabled: true, examples: [] });
    const personalize = vi
      .fn<StickerSmithApi["stickers"]["personalize"]>()
      .mockResolvedValue(null);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("stickerSmith", {
      review: agent,
      stickers: { personalize, undoEmojiFill },
    });
    const container = document.createElement("div");
    const list = createRoot(container);
    const stickers = [
      sticker("happy"),
      sticker("wave"),
      sticker("tagged", ["🫡"]),
      { ...sticker("missing"), sha256: null },
    ];
    try {
      await act(async () =>
        list.render(
          <StickerList
            packId="pack"
            stickers={stickers}
            iconStickerId={null}
            revision="current"
            linked={false}
            rootPath="/tmp/pack"
            inspector={false}
            setInspector={vi.fn()}
            refreshDetails={vi.fn().mockResolvedValue({})}
            refreshPacks={vi.fn()}
          />,
        ),
      );
      expect(container.textContent).toContain("Auto-fill emoji (1)");
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>("button.select-all")!
          .click(),
      );
      const ask = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Auto-fill emoji (2)",
      );
      expect(ask).toBeDefined();
      await act(async () => {
        ask!.click();
        await import("../src/renderer/components/emojiReview/AutoFillDialog");
      });
      const click = async (name: string, scope: ParentNode = document) => {
        const button = [...scope.querySelectorAll("button")].find(
          (b) => b.textContent === name,
        );
        expect(button, name).toBeDefined();
        await act(async () => button!.click());
      };
      await click("MCP");
      expect(document.body.textContent).toContain(
        "Automatically save the agent’s first emoji",
      );
      expect(document.body.textContent).not.toContain("Choose emoji");
      expect(personalize).not.toHaveBeenCalled();
      expect(agent.setAccess).not.toHaveBeenCalled();
      if (limit > 1) {
        await act(async () => document.querySelector("summary")!.click());
        await click(`Up to ${limit}`);
      }
      await click("Share previews & auto-fill");
      expect(agent.setAccess).toHaveBeenCalledExactlyOnceWith({
        packId: "pack",
        connectionId: connection.connectionId,
        access: "selected",
        stickerIds: ["happy", "wave"],
        revision: "current",
        fillLimit: limit,
      });
      expect(writeText.mock.calls[0][0]).toContain("complete: true");
      connection.emojiSuggestions = [
        { packId: "pack", revision: "current", suggestions: assignments },
      ];
      await act(async () => changed());
      expect(agent.applySelection).not.toHaveBeenCalled();
      expect(document.body.textContent).toContain("1 of 2 received");
      connection.emojiSuggestions[0].complete = true;
      await act(async () => changed());
      expect(agent.applySelection).toHaveBeenCalledExactlyOnceWith({
        packId: "pack",
        connectionId: connection.connectionId,
        revision: "current",
      });
      expect(container.textContent).toContain("Filled 1 of 2");
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(readLearning("pack").examples).toEqual([]);
      expect(readHistory().examples).toEqual([]);
      await click("Undo fill", container);
      expect(undoEmojiFill).toHaveBeenCalledExactlyOnceWith({
        packId: "pack",
        assignments,
      });
      expect(container.textContent).not.toContain("Undo fill");
    } finally {
      act(() => {
        list.unmount();
      });
    }
  },
);

it.each(["Local", "Codex", "Claude Code"] as const)(
  "runs %s directly without clipboard, MCP, or per-sticker approval",
  async (source) => {
    const { default: AutoFillDialog } =
      await import("../src/renderer/components/emojiReview/AutoFillDialog");
    const autoFill = vi
      .fn<StickerSmithApi["stickers"]["autoFill"]>()
      .mockResolvedValue({
        packId: "pack",
        source: source === "Local" ? "Local vision" : source,
        assignments: [{ stickerId: "happy", emojis: ["🥰"] }],
      });
    const unsubscribe = vi.fn();
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { clipboard: { writeText }, userAgent: "test" });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("stickerSmith", {
      stickers: { autoFill, onAutoFillProgress: () => unsubscribe },
    });
    const onFilled = vi.fn();
    const root = createRoot(document.createElement("div"));
    const example = { stickerId: "manual", emojis: ["🥳"] };
    storeLearning("pack", { enabled: true, examples: [example] });
    const button = (name: string) =>
      [...document.querySelectorAll("button")].find(
        (b) => b.textContent === name,
      )!;
    try {
      await act(async () =>
        root.render(
          <AutoFillDialog
            packId="pack"
            revision="now"
            targets={[sticker("happy")]}
            allStickers={[sticker("happy"), sticker("manual", ["🥳"])]}
            onClose={vi.fn()}
            onFilled={onFilled}
          />,
        ),
      );
      expect(button("Local").getAttribute("aria-pressed")).toBe("true");
      expect(button("MCP").disabled).toBe(true);
      if (source !== "Local") {
        await act(async () => button(source).click());
        expect(document.body.textContent).toContain(
          source === "Codex" ? "OpenAI" : "Anthropic",
        );
        expect(document.body.textContent).toContain(
          source === "Codex" ? "gpt-6.3-astra" : "Claude Code default",
        );
      }
      expect(autoFill).not.toHaveBeenCalled();
      await act(async () =>
        button(
          source === "Local" ? "Auto-fill locally" : `Send to ${source} & fill`,
        ).click(),
      );
      const expected = {
        jobId: expect.any(String),
        packId: "pack",
        revision: "now",
        stickerIds: ["happy"],
        limit: 1,
      };
      expect(autoFill).toHaveBeenCalledExactlyOnceWith(
        source !== "Local"
          ? {
              ...expected,
              source: source === "Codex" ? "codex" : "claude",
              model: source === "Codex" ? "gpt-6.3-astra" : undefined,
              sharePreviews: true,
            }
          : {
              ...expected,
              source: "local",
              examples: [example],
              history: { enabled: false, examples: [] },
              aliases: [],
            },
      );
      expect(onFilled).toHaveBeenCalledOnce();
      expect(unsubscribe).toHaveBeenCalledOnce();
      expect(writeText).not.toHaveBeenCalled();
      expect(readLearning("pack").examples).toEqual([example]);
    } finally {
      act(() => root.unmount());
    }
  },
);

it("cancels an outstanding Claude Code job when review closes and ignores a late response", async () => {
  const { default: AutoFillDialog } =
    await import("../src/renderer/components/emojiReview/AutoFillDialog");
  const pending =
    Promise.withResolvers<
      Awaited<ReturnType<StickerSmithApi["stickers"]["autoFill"]>>
    >();
  const autoFill = vi.fn<StickerSmithApi["stickers"]["autoFill"]>(
    () => pending.promise,
  );
  const cancelAutoFill = vi.fn().mockResolvedValue(undefined);
  const onFilled = vi.fn();
  const root = createRoot(document.createElement("div"));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("stickerSmith", {
    stickers: { autoFill, cancelAutoFill, onAutoFillProgress: () => vi.fn() },
  });
  const button = (name: string) =>
    [...document.querySelectorAll("button")].find(
      (b) => b.textContent === name,
    )!;
  await act(async () =>
    root.render(
      <AutoFillDialog
        packId="pack"
        revision="now"
        targets={[sticker("happy")]}
        allStickers={[sticker("happy")]}
        onClose={vi.fn()}
        onFilled={onFilled}
      />,
    ),
  );
  await act(async () => button("Codex").click());
  await act(async () => button("Claude Code").click());
  const input = document.querySelector("details input")!;
  const setModel = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  expect(document.body.textContent).not.toContain("gpt-6.3-astra");
  await setModel("--help");
  expect(button("Send to Claude Code & fill").disabled).toBe(true);
  await setModel("sonnet");
  await act(async () => button("Send to Claude Code & fill").click());
  expect(autoFill.mock.calls[0][0]).toMatchObject({
    source: "claude",
    model: "sonnet",
    sharePreviews: true,
  });
  expect(button("Local").disabled).toBe(true);
  act(() => root.unmount());
  expect(cancelAutoFill).toHaveBeenCalledExactlyOnceWith(
    autoFill.mock.calls[0][0].jobId,
  );
  await act(async () =>
    pending.resolve({ packId: "pack", source: "Claude Code", assignments: [] }),
  );
  expect(onFilled).not.toHaveBeenCalled();
});
