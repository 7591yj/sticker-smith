import { act } from "react";
import { expect, it, onTestFinished, vi } from "vitest";
import type { StickerPack } from "@sticker-smith/shared";
import {
  createConnectedTelegramState,
  createPack,
  createTelegramMetadata,
  createTelegramPack,
  installStickerSmithMock,
  renderApp,
} from "./helpers";

function click(label: string) {
  const button = [...document.querySelectorAll("button")].find(
    (item) => item.textContent === label,
  );
  if (!button || button.disabled) throw Error("Unavailable button " + label);
  return act(async () => button.click());
}

async function openReview(pack: StickerPack) {
  const linked = !!pack.telegram;
  const sticker = {
    id: "one",
    packId: pack.id,
    order: 0,
    relativePath: "one.webm",
    absolutePath: "/tmp/one.webm",
    originalFileName: "one.mp4",
    emojiList: ["😅"],
    sha256: null,
    sizeBytes: 1,
    importedAt: pack.createdAt,
    updatedAt: pack.updatedAt,
  };
  installStickerSmithMock({
    getState: async () => createConnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
    list: async () => [pack],
    get: async () => ({ pack, stickers: [sticker] }),
  });
  const send = vi.fn(async () => {
    pack = {
      ...pack,
      telegram: createTelegramMetadata({
        shortName: linked ? "telegram_pack" : "sample_pack",
        lastPublishedAt: "2026-03-13T00:00:00.000Z",
      }),
    };
  });
  Object.assign(window.stickerSmith.telegram, {
    review: async () => ({
      revision: pack.updatedAt,
      fingerprint: "remote",
      rows: [
        {
          key: "title",
          label: "Title",
          changed: true,
          source: "New",
          verified: "Old",
          live: "Old",
        },
      ],
    }),
    [linked ? "updateTelegramPack" : "publishLocalPack"]: send,
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { root, container } = await renderApp();
  onTestFinished(async () => {
    await act(async () => root.unmount());
    container.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".project-link")!.click(),
  );
  await click(linked ? "Review update" : "Review for Telegram");
  const list = vi.mocked(window.stickerSmith.packs.list).mockClear();
  const get = vi.mocked(window.stickerSmith.packs.get).mockClear();
  return { list, get, send };
}

it.each([
  ["Publish to Telegram", createPack()],
  ["Update this link", createTelegramPack()],
] as const)(
  "refreshes the list and details once on %s",
  async (label, pack) => {
    const { list, get, send } = await openReview(pack);
    await click(label);
    expect(send).toHaveBeenCalledOnce();
    expect(list).toHaveBeenCalledOnce();
    expect(get).toHaveBeenCalledExactlyOnceWith(pack.id);
    expect(document.querySelector(".receipt")?.textContent).toContain(
      " Published ",
    );
  },
);

it.each([
  ["Publish to Telegram", "list", createPack(), 1],
  ["Update this link", "list", createTelegramPack(), 2],
  ["Update this link", "get", createTelegramPack(), 2],
] as const)(
  "retries refresh without a receipt when %s fails on %s",
  async (label, read, pack, gets) => {
    const { list, get } = await openReview(pack);
    const request = read === "list" ? list : get;
    request.mockRejectedValueOnce(new Error("Refresh failed"));
    await click(label);
    expect(document.body.textContent).toContain("Refresh failed");
    expect(document.body.textContent).not.toContain("Published link verified");
    expect(list).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledTimes(gets);
  },
);

it("refreshes the list and details after saving a title without publishing", async () => {
  const pack = createTelegramPack();
  const { list, get, send } = await openReview(pack);
  const setTelegramTitle = vi.fn();
  Object.assign(window.stickerSmith.packs, { setTelegramTitle });
  await click("Edit title");
  const input = document.querySelector<HTMLInputElement>(".destination input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "New title");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Save title & review");
  expect(setTelegramTitle).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
  expect(list).toHaveBeenCalledOnce();
  expect(get).toHaveBeenCalledExactlyOnceWith(pack.id);
  expect(document.querySelector(".receipt")).toBeNull();
});
