import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { directAgentSchema, type StickerItem } from "@sticker-smith/shared";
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
    sha256: "abc",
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

it("only opts in explicitly and scopes each review to successful new untagged conversions", () => {
  expect(importBatch(details)).toBeUndefined();
  storeImportPreference({ source: "local" });
  expect(importBatch(details, ["happy", "tagged", "broken"])?.stickers).toEqual(
    [stickers[1]],
  );
  expect(importBatch(details, [])).toBeUndefined();
  storeImportPreference({ source: "off" });
  expect(importBatch(details)).toBeUndefined();
});

it.each(directAgentSchema.options)(
  "prepares %s picks without a clipboard prompt, grants or saved changes",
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
        limit: 3,
      }),
    );
    expect(result.suggestions.get("wave")?.[0].emoji).toBe("😅");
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
  expect((await run()).suggestions.get("happy")?.[0]).toEqual({
    emoji: "😆",
    reason: "MCP",
  });
  expect(sampleImport).toHaveBeenCalledExactlyOnceWith({
    packId: pack.id,
    connectionId: connection.connectionId,
    revision: pack.updatedAt,
    stickerIds: ["wave", "happy"],
  });
  connection.connectionId = crypto.randomUUID();
  expect((await run()).notice).toMatch(/connection ended/);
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

it("opens settings before the first import, preselects model choices, and only writes reviewed picks", async () => {
  let created = false;
  installStickerSmithMock({
    getState: async () => createDisconnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
    list: async () => (created ? [pack] : []),
    get: async () => details,
  });
  let menu = (command: string) => {
    throw Error(command);
  };
  const personalize = vi
    .fn()
    .mockResolvedValue({ predictions: results, learned: 0 });
  const fillEmptyEmojis = vi.fn().mockResolvedValue(details);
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
    act(() => menu("emoji-settings"));
    act(() =>
      document
        .querySelectorAll<HTMLInputElement>(".emoji-settings input")[1]
        .click(),
    );
    await click("Save settings");
    expect(readImportPreference()).toEqual({ source: "local" });
    await click("Choose files");
    await act(async () => {
      await import("../src/renderer/components/emojiReview/EmojiReviewDialog");
    });
    expect(personalize).toHaveBeenCalledExactlyOnceWith({
      packId: pack.id,
      targetIds: ["wave", "happy"],
      examples: [],
    });
    expect(document.querySelector(".review-list")?.textContent).toContain("😅");
    expect(document.querySelector(".review-list")?.textContent).toContain("😆");
    expect(fillEmptyEmojis).not.toHaveBeenCalled();
    await click("👋");
    await click("Skip");
    await click("Save (1)");
    expect(fillEmptyEmojis).toHaveBeenCalledExactlyOnceWith({
      packId: pack.id,
      assignments: [{ stickerId: "wave", emojis: ["👋"] }],
    });
  } finally {
    await act(async () => root.unmount());
  }
});
