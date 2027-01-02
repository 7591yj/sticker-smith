import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  directAgentSchema,
  type FillEmptyEmojisInput,
  type StickerItem,
} from "@sticker-smith/shared";
import {
  createPack,
  createDisconnectedTelegramState,
  installStickerSmithMock,
  renderApp,
} from "./helpers";
import {
  readImportPreference,
  storeImportPreference,
} from "../src/renderer/components/emojiReview/importPreferences";
import {
  importBatch,
  suggestAfterImport,
} from "../src/renderer/components/emojiReview/importSuggestions";
import { useImportEmoji } from "../src/renderer/components/emojiReview/useImportEmoji";
import { useManualEmojiEdit } from "../src/renderer/components/emojiReview/manualEditing";
import { storeLearning } from "../src/renderer/components/emojiReview/preferences";

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const pack = createPack();
function sticker(id: string, emojiList: string[] = []): StickerItem {
  return {
    id,
    emojiList,
    packId: pack.id,
    sha256: "a".repeat(64),
    order: 1,
    relativePath: id + ".webm",
    originalFileName: id + ".mp4",
    absolutePath: "/tmp/" + id + ".webm",
    sizeBytes: 50,
    importedAt: pack.createdAt,
    updatedAt: pack.updatedAt,
  };
}
const stickers = [
  sticker("wave"),
  sticker("happy"),
  sticker("tagged", ["🤔"]),
  { ...sticker("broken"), sha256: null },
];
const details = { pack, stickers };
const results = [
  { stickerId: "wave", emojis: ["😅", "👋"] },
  { stickerId: "happy", emojis: ["😆", "🙂"] },
];

it("only opts in explicitly and scopes each fill to successful new untagged conversions", () => {
  expect(importBatch(details)).toBeUndefined();
  storeImportPreference({ source: "local" });
  expect(importBatch(details, ["happy", "tagged", "broken"])?.stickers).toEqual(
    [stickers[1]],
  );
  expect(importBatch(details, [])).toBeUndefined();
  storeImportPreference({ source: "off" });
  expect(importBatch(details)).toBeUndefined();
});

async function runImport(ids?: string[]) {
  const root = createRoot(document.createElement("div"));
  const refresh = { refreshDetails: vi.fn(), refreshPacks: vi.fn() };
  function Queue({ editing }: { editing: boolean }) {
    useManualEmojiEdit(pack.id, editing);
    const { enqueue } = useImportEmoji(refresh);
    useEffect(() => enqueue(details, ids), [enqueue]);
    return null;
  }
  try {
    await act(async () => root.render(<Queue editing />));
    expect(window.stickerSmith.packs.get).not.toHaveBeenCalled();
    await act(async () => root.render(<Queue editing={false} />));
  } finally {
    act(() => root.unmount());
  }
}

it.each([...directAgentSchema.options, "mcp"] as const)(
  "rechecks only eligible imports before sending the latest revision to %s",
  async (source) => {
    const connection = { connectionId: "client", client: "Test" };
    storeImportPreference(
      source === "mcp"
        ? { source, ...connection }
        : { source, sharePreviews: true },
    );
    const get = vi.fn().mockResolvedValue({
      pack: { ...pack, updatedAt: "latest" },
      stickers: [stickers[0], { ...stickers[1], sha256: "b".repeat(64) }],
    });
    const ask = vi
      .fn()
      .mockResolvedValue(source === "mcp" ? [] : { assignments: [] });
    vi.stubGlobal("stickerSmith", {
      packs: { get },
      stickers: { suggestEmoji: ask, onAutoFillProgress: () => () => {} },
      review: {
        state: async () => ({ ...connection, sampling: true }),
        sampleImport: ask,
      },
    });
    await runImport(["wave", "happy", "broken"]);
    expect(get).toHaveBeenCalledExactlyOnceWith(pack.id, ["wave", "happy"]);
    expect(ask).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ revision: "latest", stickerIds: ["wave"] }),
    );
  },
);

it.each([{ ids: undefined }, { ids: stickers.map((s) => s.id) }])(
  "keeps whole-pack reads for imports covering the pack ($ids)",
  async ({ ids }) => {
    storeImportPreference({ source: "codex", sharePreviews: true });
    const get = vi.fn().mockResolvedValue(details);
    const suggestEmoji = vi.fn().mockResolvedValue(null);
    vi.stubGlobal("stickerSmith", {
      packs: { get },
      stickers: { suggestEmoji, onAutoFillProgress: () => () => {} },
    });
    await runImport(ids);
    expect(get).toHaveBeenCalledExactlyOnceWith(pack.id);
    expect(suggestEmoji).toHaveBeenCalledOnce();
  },
);

it("keeps current examples from outside the import for local tagging", async () => {
  const examples = [{ stickerId: "tagged", emojis: ["🤔"] }];
  storeLearning(pack.id, { enabled: true, examples });
  storeImportPreference({ source: "local" });
  const get = vi.fn().mockResolvedValue(details);
  const personalize = vi.fn().mockResolvedValue({ predictions: [] });
  vi.stubGlobal("stickerSmith", { packs: { get }, stickers: { personalize } });
  await runImport(["happy"]);
  expect(get).toHaveBeenCalledExactlyOnceWith(pack.id);
  expect(personalize).toHaveBeenCalledExactlyOnceWith(
    { packId: pack.id, targetIds: ["happy"], examples },
    "import",
  );
});

it.each(directAgentSchema.options)(
  "requests only the top %s choice for each new sticker",
  async (source) => {
    const suggestEmoji = vi.fn().mockResolvedValue({ assignments: results });
    const save = vi.fn();
    vi.stubGlobal("stickerSmith", {
      stickers: { suggestEmoji, autoFill: save, fillEmptyEmojis: save },
    });
    storeImportPreference({ source, sharePreviews: true });
    const result = await suggestAfterImport(
      importBatch(details)!,
      new AbortController().signal,
    );
    expect(suggestEmoji).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        source,
        sharePreviews: true,
        stickerIds: ["wave", "happy"],
        revision: pack.updatedAt,
        limit: 1,
      }),
    );
    expect(result.assignments.map((a) => a.emojis)).toEqual([["😅"], ["😆"]]);
    expect(save).not.toHaveBeenCalled();
  },
);

it("limits automatic preview requests to the approved MCP connection", async () => {
  const connection = {
    connectionId: crypto.randomUUID(),
    client: "Test",
    sampling: true,
  };
  const sampleImport = vi.fn().mockResolvedValue(results);
  vi.stubGlobal("stickerSmith", {
    review: { state: async () => connection, sampleImport },
  });
  storeImportPreference({
    source: "mcp",
    client: connection.client,
    connectionId: connection.connectionId,
  });
  const run = () =>
    suggestAfterImport(importBatch(details)!, new AbortController().signal);
  expect((await run()).assignments.map((a) => a.emojis)).toEqual([
    ["😅"],
    ["😆"],
  ]);
  expect(sampleImport).toHaveBeenCalledExactlyOnceWith({
    packId: pack.id,
    connectionId: connection.connectionId,
    revision: pack.updatedAt,
    stickerIds: ["wave", "happy"],
  });
  connection.connectionId = crypto.randomUUID();
  expect(await run()).toMatchObject({
    assignments: [],
    notice: expect.stringContaining("MCP disconnected"),
  });
  expect(sampleImport).toHaveBeenCalledOnce();
});

it("cancels the active request and drops late responses", async () => {
  const cancelAutoFill = vi.fn().mockResolvedValue(undefined);
  const suggestEmoji = vi.fn().mockResolvedValue({ assignments: results });
  vi.stubGlobal("stickerSmith", { stickers: { suggestEmoji, cancelAutoFill } });
  storeImportPreference({ source: "codex", sharePreviews: true });
  const controller = new AbortController();
  const pending = suggestAfterImport(importBatch(details)!, controller.signal);
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(cancelAutoFill).toHaveBeenCalledExactlyOnceWith(
    suggestEmoji.mock.calls[0][0].jobId,
  );
});

it("leaves unmatched stickers empty and never guesses after a remote failure", async () => {
  const suggestEmoji = vi
    .fn()
    .mockResolvedValueOnce({ assignments: results.slice(0, 1) })
    .mockRejectedValueOnce(Error("offline"));
  vi.stubGlobal("stickerSmith", { stickers: { suggestEmoji } });
  storeImportPreference({ source: "codex", sharePreviews: true });
  const run = () =>
    suggestAfterImport(importBatch(details)!, new AbortController().signal);
  expect((await run()).assignments.map((a) => a.stickerId)).toEqual(["wave"]);
  expect((await run()).assignments).toEqual([]);
});

it("opens app settings with the comma shortcut and only opts into preview sharing after saving", async () => {
  installStickerSmithMock({
    getState: async () => createDisconnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
  });
  const { root } = await renderApp();
  try {
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: ",", metaKey: true }),
      );
    });
    const dialog = document.querySelector(".emoji-settings")!;
    const source = (value: string) =>
      dialog.querySelector<HTMLInputElement>(`input[value="${value}"]`)!;
    expect(source("off").checked).toBe(true);
    expect(source("mcp").disabled).toBe(true);
    act(() => source("codex").click());
    expect(dialog.textContent).toContain("OpenAI");
    act(() => source("claude").click());
    expect(dialog.textContent).toContain("Anthropic");
    expect(readImportPreference()).toEqual({ source: "off" });
    act(() =>
      dialog.querySelector<HTMLButtonElement>(".MuiButton-contained")!.click(),
    );
    expect(readImportPreference()).toEqual({
      source: "claude",
      sharePreviews: true,
    });
  } finally {
    await act(async () => root.unmount());
  }
});

it("stops sharing when the import source is disabled and ignores late picks", async () => {
  installStickerSmithMock({
    getState: async () => createDisconnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
    get: async () => details,
  });
  const pending = Promise.withResolvers<{ assignments: typeof results }>();
  const suggestEmoji = vi.fn(() => pending.promise);
  const cancelAutoFill = vi.fn().mockResolvedValue(undefined);
  const fillEmptyEmojis = vi.fn();
  Object.assign(window.stickerSmith, {
    stickers: {
      suggestEmoji,
      cancelAutoFill,
      fillEmptyEmojis,
      onAutoFillProgress: () => () => {},
    },
  });
  Object.assign(window.stickerSmith.packs, {
    createFromFiles: async () => details,
  });
  const choice = { source: "codex", sharePreviews: true } as const;
  storeImportPreference(choice);
  const { root } = await renderApp();
  try {
    const choose = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith("Choose files"),
    );
    await act(async () => choose!.click());
    expect(suggestEmoji).toHaveBeenCalledOnce();
    act(() => storeImportPreference(choice));
    expect(cancelAutoFill).not.toHaveBeenCalled();
    act(() => storeImportPreference({ source: "off" }));
    expect(cancelAutoFill).toHaveBeenCalledOnce();
    await act(async () => pending.resolve({ assignments: results }));
    expect(fillEmptyEmojis).not.toHaveBeenCalled();
    expect(document.querySelector(".import-status")).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

it("keeps the gallery interactive and saves just the first prediction after import", async () => {
  let current = details;
  let created = false;
  installStickerSmithMock({
    getState: async () => createDisconnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
    list: async () => (created ? [pack] : []),
    get: async () => current,
  });
  let menu = (command: string) => {
    throw Error(command);
  };
  const pending = Promise.withResolvers<{
    predictions: typeof results;
    learned: number;
  }>();
  const personalize = vi.fn(() => pending.promise);
  const fillEmptyEmojis = vi.fn(async () => {
    current = {
      pack,
      stickers: stickers.map((s, i) =>
        i < 2 ? { ...s, emojiList: [results[i].emojis[0]] } : s,
      ),
    };
    return current;
  });
  Object.assign(window.stickerSmith, {
    stickers: { personalize, fillEmptyEmojis },
    onMenuCommand: (fn: typeof menu) => {
      menu = fn;
      return () => {};
    },
  });
  Object.assign(window.stickerSmith.packs, {
    createFromFiles: async () => {
      created = true;
      return details;
    },
  });
  const { root } = await renderApp();
  const click = async (name: string) => {
    const button = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith(name),
    );
    expect(button, name).toBeDefined();
    await act(async () => button!.click());
  };
  try {
    act(() => menu(","));
    act(() =>
      document
        .querySelector<HTMLInputElement>(
          '.emoji-settings input[value="local"]',
        )!
        .click(),
    );
    await click("Save settings");
    expect(readImportPreference()).toEqual({ source: "local" });
    await click("Choose files");
    expect(document.querySelector(".contact-sheet")).toBeTruthy();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(
      document.querySelector(".grid-foot .import-status")?.textContent,
    ).toContain("Adding emoji");
    expect(
      document.querySelector(".grid-foot .import-status button")?.textContent,
    ).toBe("Cancel");
    expect(document.querySelector(".grid-foot .grid-tip")).toBeNull();
    expect(fillEmptyEmojis).not.toHaveBeenCalled();
    await act(async () =>
      pending.resolve({ predictions: results, learned: 0 }),
    );
    expect(personalize).toHaveBeenCalledExactlyOnceWith(
      {
        packId: pack.id,
        targetIds: ["wave", "happy"],
        examples: [],
      },
      "import",
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector(".import-status")).toBeNull();
    expect(document.querySelector(".grid-foot .grid-tip")?.textContent).toBe(
      "Saved locally",
    );
    expect(
      [...document.querySelectorAll(".caption .tags")]
        .slice(0, 3)
        .map((node) => node.textContent),
    ).toEqual(["😅", "😆", "🤔"]);
    expect(fillEmptyEmojis).toHaveBeenCalledExactlyOnceWith({
      packId: pack.id,
      assignments: results.map((r) => ({
        stickerId: r.stickerId,
        emojis: [r.emojis[0]],
        expectedSha256: "a".repeat(64),
      })),
    });
  } finally {
    await act(async () => root.unmount());
  }
});

it("holds automatic picks until staged review choices have been saved", async () => {
  let current = details;
  let created = false;
  installStickerSmithMock({
    getState: async () => createDisconnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
    list: async () => (created ? [pack] : []),
    get: async () => current,
  });
  const pending = Promise.withResolvers<{ assignments: typeof results }>();
  const fillEmptyEmojis = vi.fn(
    async ({ assignments }: FillEmptyEmojisInput) => {
      current = {
        pack,
        stickers: current.stickers.map((item) => {
          const pick = assignments.find((a) => a.stickerId === item.id);
          return !item.emojiList.length && pick
            ? { ...item, emojiList: pick.emojis }
            : item;
        }),
      };
      return current;
    },
  );
  Object.assign(window.stickerSmith, {
    stickers: {
      suggestEmoji: () => pending.promise,
      onAutoFillProgress: () => () => {},
      personalize: async () => null,
      fillEmptyEmojis,
    },
  });
  Object.assign(window.stickerSmith.packs, {
    createFromFiles: async () => {
      created = true;
      return details;
    },
  });
  storeImportPreference({ source: "codex", sharePreviews: true });
  const { root } = await renderApp();
  const click = async (name: string) => {
    const button = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith(name),
    );
    expect(button, name).toBeDefined();
    await act(async () => button!.click());
  };
  try {
    await click("Choose files");
    await act(async () => {
      await import("../src/renderer/components/emojiReview/EmojiReviewDialog");
      document
        .querySelector<HTMLButtonElement>('[aria-label="Review emoji"]')!
        .click();
    });
    await click("👋");
    await act(async () => pending.resolve({ assignments: results }));
    expect(fillEmptyEmojis).not.toHaveBeenCalled();
    await click("Save (1)");
    expect(fillEmptyEmojis).toHaveBeenCalledTimes(2);
    expect(fillEmptyEmojis.mock.calls[0][0].assignments).toEqual([
      { stickerId: "wave", emojis: ["👋"] },
    ]);
    expect(current.stickers.map((s) => s.emojiList)).toEqual([
      ["👋"],
      ["😆"],
      ["🤔"],
      [],
    ]);
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([true, false])(
  "refreshes saved emoji details only while the imported pack is selected (switched away: %s)",
  async (switched) => {
    const other = createPack({ id: "other", name: "Other" });
    let created = false;
    installStickerSmithMock({
      getState: async () => createDisconnectedTelegramState(),
      syncOwnedPacks: vi.fn(),
      list: async () => (created ? [pack, other] : []),
      get: async (id) =>
        id === pack.id ? details : { pack: other, stickers: [] },
    });
    const pending = Promise.withResolvers<void>();
    const fillEmptyEmojis = vi.fn(() => pending.promise);
    Object.assign(window.stickerSmith, {
      stickers: {
        personalize: async () => ({ predictions: results, learned: 0 }),
        fillEmptyEmojis,
      },
    });
    Object.assign(window.stickerSmith.packs, {
      createFromFiles: async () => {
        created = true;
        return details;
      },
    });
    storeImportPreference({ source: "local" });
    const { root, container } = await renderApp();
    const click = async (label: string) => {
      const button = [...container.querySelectorAll("button")].find((item) =>
        item.textContent?.startsWith(label),
      );
      await act(async () => button!.click());
    };
    try {
      await click("Choose files");
      expect(fillEmptyEmojis).toHaveBeenCalledOnce();
      if (switched) await click(other.name);
      const get = vi.mocked(window.stickerSmith.packs.get).mockClear();
      const list = vi.mocked(window.stickerSmith.packs.list).mockClear();
      await act(async () => pending.resolve());
      expect(fillEmptyEmojis).toHaveBeenCalledOnce();
      expect(list).toHaveBeenCalledOnce();
      expect(get).toHaveBeenCalledTimes(switched ? 0 : 1);
      if (switched) await click(pack.name);
      expect(get).toHaveBeenCalledExactlyOnceWith(pack.id);
    } finally {
      await act(async () => root.unmount());
    }
  },
);
