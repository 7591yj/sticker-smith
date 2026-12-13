import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StickerList } from "../src/renderer/components/StickerList";
import {
  createConnectedTelegramState,
  createPack,
  createTelegramPack,
  createDisconnectedTelegramState,
  installStickerSmithMock,
  renderApp,
} from "./helpers";

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

it("finds an existing linked project by a pasted t.me link in the combined library", async () => {
  installStickerSmithMock({
    getState: async () => createDisconnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
    list: async () => [
      createPack({ name: "Local project" }),
      createTelegramPack(),
    ],
  });
  const { root, container } = await renderApp();
  const input = container.querySelector<HTMLInputElement>(
    '[aria-label="Find pack or link"]',
  )!;
  const filter = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const library = container.querySelector(".pack-list")!;
  expect(library.textContent).toContain("Local project");
  filter("https://t.me/addstickers/TELEGRAM_pack");
  expect(library.textContent).not.toContain("Local project");
  expect(library.textContent).toContain("Telegram Pack");
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
  });
  expect(container.querySelector(".pack-title")?.textContent).toContain(
    "Telegram Pack",
  );
  expect(input.value).toBe("");
  filter("missing");
  expect(container.textContent).toContain("No matching packs");
  await act(async () => root.unmount());
});

it("extends and shrinks a keyboard range, preserves shift-click and persists manual order", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const pack = createPack();
  const stickers = ["one", "two", "three"].map((id, order) => ({
    id,
    order,
    packId: pack.id,
    relativePath: id + ".webm",
    absolutePath: "/tmp/" + id + ".webm",
    originalFileName: id + ".mp4",
    emojiList: ["⭐"],
    sha256: null,
    sizeBytes: 1,
    importedAt: pack.createdAt,
    updatedAt: pack.updatedAt,
  }));
  const setInspector = vi.fn();
  const reorder = vi.fn(async () => ({ pack, stickers }));
  Object.assign(window, { stickerSmith: { stickers: { reorder } } });
  await act(async () =>
    root.render(
      <StickerList
        packId={pack.id}
        stickers={stickers}
        iconStickerId={null}
        inspector={true}
        setInspector={setInspector}
        linked={false}
        revision={pack.updatedAt}
        rootPath={pack.rootPath}
        refreshPacks={vi.fn()}
        refreshDetails={async () => ({ pack, stickers })}
      />,
    ),
  );
  const cards = Array.from(
    container.querySelectorAll<HTMLElement>(
      '[aria-label^="Sticker "][aria-pressed]',
    ),
  );
  const press = (
    index: number,
    key: string,
    modifiers: KeyboardEventInit = {},
  ) =>
    act(async () => {
      cards[index]!.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, ...modifiers }),
      );
    });
  const selection = () => cards.map((c) => c.getAttribute("aria-pressed"));
  expect(cards.map((card) => card.tabIndex)).toEqual([0, -1, -1]);
  expect(container.querySelector(".emoji-line")?.textContent).toBe("⭐");
  expect(
    container
      .querySelector('.emoji-line [role="img"]')
      ?.getAttribute("aria-label"),
  ).toBe("star");
  expect(container.querySelector(".move-row")).toBeNull();
  await press(0, " ");
  await press(0, "ArrowRight", { shiftKey: true });
  expect(selection()).toEqual(["true", "true", "false"]);
  expect(container.querySelector(".batch")?.textContent).toContain(
    "Replace emoji on 2 stickers",
  );
  expect(document.activeElement).toBe(cards[1]);
  expect(cards.map((card) => card.tabIndex)).toEqual([-1, 0, -1]);
  const cells = Array.from(container.querySelectorAll<HTMLElement>(".cell"));
  const grid = container.querySelector<HTMLElement>(".contact-sheet")!;
  grid.style.gridTemplateColumns = "100px 100px 100px";
  grid.style.columnGap = "5px";
  cells.forEach((cell, index) => {
    vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(
      new DOMRect(index * 105, 0, 100, 140),
    );
  });
  const dataTransfer = { setData: vi.fn() };
  const drag = (target: HTMLElement, type: string, clientX: number) =>
    act(async () => {
      target.dispatchEvent(
        Object.assign(
          new MouseEvent(type, {
            clientX,
            clientY: 30,
            bubbles: true,
            cancelable: true,
          }),
          { dataTransfer },
        ),
      );
    });
  await drag(cards[1]!, "dragstart", 130);
  expect(container.querySelectorAll('[data-dragging="true"]')).toHaveLength(2);
  await drag(cards[2]!, "dragover", 220);
  expect(cells[2]?.dataset.insert).toBe("before");
  await drag(grid, "dragover", 209);
  expect(cells[2]?.dataset.insert).toBe("before");
  await drag(cards[2]!, "dragover", 280);
  expect(cells[2]?.dataset.insert).toBe("after");
  expect(cells[2]?.querySelector(".order")?.textContent).toBe("03");
  await drag(cards[2]!, "drop", 280);
  expect(reorder).toHaveBeenCalledExactlyOnceWith({
    packId: pack.id,
    stickerIds: ["one", "two"],
    beforeStickerId: null,
  });
  expect(container.querySelector("[data-insert]")).toBeNull();
  expect(selection()).toEqual(["true", "true", "false"]);
  reorder.mockClear();
  await press(1, "ArrowLeft", { shiftKey: true });
  expect(selection()).toEqual(["true", "false", "false"]);
  await press(0, "ArrowRight");
  await press(1, "ArrowLeft", { shiftKey: true });
  expect(cards.map((card) => card.tabIndex)).toEqual([0, -1, -1]);
  await press(0, " ");
  await act(async () => {
    cards[2]!.firstElementChild!.dispatchEvent(
      new MouseEvent("click", { bubbles: true, shiftKey: true }),
    );
  });
  expect(selection()).toEqual(["true", "true", "true"]);
  await press(0, "ArrowRight", { altKey: true });
  expect(reorder).not.toHaveBeenCalled();
  await press(0, " ");
  await press(0, "ArrowRight", { shiftKey: true });
  await press(1, "ArrowRight", { altKey: true });
  expect(reorder).toHaveBeenCalledWith({
    packId: pack.id,
    stickerIds: ["one", "two"],
    beforeStickerId: null,
  });
  expect(selection()).toEqual(["true", "true", "false"]);
  await press(0, " ");
  await press(0, "ArrowRight", { altKey: true });
  expect(reorder).toHaveBeenCalledWith({
    packId: pack.id,
    stickerId: "one",
    beforeStickerId: "three",
  });
  expect(
    container.querySelector('aside[aria-label="Sticker inspector"]'),
  ).not.toBeNull();
  expect(container.querySelector('[aria-label="Sticker loop"]')).not.toBeNull();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await press(0, "Enter");
  expect(setInspector).toHaveBeenCalledWith(true);
  expect(
    document.querySelector('[aria-label="Sticker inspector"]'),
  ).not.toBeNull();
  await act(async () => root.unmount());
});

it("applies phone choices to the draft before confirming a fresh review on the original link", async () => {
  let pack = createTelegramPack();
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
  const row = {
    key: "item:1",
    label: "one.mp4",
    source: "😅",
    verified: "🤔",
    live: "😎",
    changed: true,
    conflict: true,
  };
  const review = vi.fn(async () => ({
    revision: pack.updatedAt,
    fingerprint: "remote",
    rows: [row],
  }));
  const resolveReview = vi.fn(async () => {
    pack = { ...pack, updatedAt: "2026-03-13T00:00:00.000Z" };
    row.conflict = false;
  });
  const updateTelegramPack = vi.fn();
  Object.assign(window, {
    stickerSmith: {
      packs: {
        list: async () => [pack],
        get: async () => ({
          pack,
          stickers: row.conflict ? [{ ...sticker, emojiList: [] }] : [sticker],
        }),
      },
      telegram: {
        getState: async () => createConnectedTelegramState(),
        subscribe: () => () => {},
        syncOwnedPacks: async () => {},
        review,
        resolveReview,
        updateTelegramPack,
      },
      conversion: { subscribe: () => () => {} },
    },
  });
  const { root } = await renderApp();
  const button = (text: string) => {
    const match = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(text),
    );
    if (!match) throw Error("Missing button " + text);
    return match;
  };
  const click = (text: string) => act(async () => button(text).click());
  await click("Telegram Pack");
  await click("Review update");
  expect(button("Apply choices").disabled).toBe(true);
  const destination = document.querySelector(".destination");
  expect(destination?.textContent).toContain("Choose versions for the draft");
  expect(destination?.textContent).not.toContain("Choose emoji");
  expect(destination?.textContent).not.toContain("Edit title");
  const versions = document.querySelectorAll<HTMLInputElement>(
    '[role="radiogroup"] input',
  );
  expect(versions).toHaveLength(2);
  await act(async () => versions[1].click());
  expect(versions[1].checked).toBe(true);
  await act(async () => versions[0].click());
  expect(versions[0].checked).toBe(true);
  expect(versions[1].checked).toBe(false);
  await click("Apply choices");
  expect(document.body.textContent).toContain(
    "Draft saved against the latest Telegram version",
  );
  expect(destination?.textContent).toContain("Edit title");
  expect(resolveReview).toHaveBeenCalledWith(
    expect.objectContaining({ choices: { "item:1": "project" } }),
  );
  expect(updateTelegramPack).not.toHaveBeenCalled();
  expect(review).toHaveBeenCalledTimes(2);
  await click("Update this link");
  expect(updateTelegramPack).toHaveBeenCalledWith({
    packId: pack.id,
    review: { revision: pack.updatedAt, fingerprint: "remote" },
  });
  expect(document.body.textContent).toContain("Published link verified");
  expect(document.body.textContent).toContain(
    "https://t.me/addstickers/telegram_pack",
  );
  await click("Done");
  expect(
    document
      .querySelector('.project-link[aria-current="true"]')
      ?.getAttribute("title"),
  ).toContain("telegram_pack");
  await act(async () => root.unmount());
});

it("opens an interrupted project at review and preserves its title and link while disconnected", async () => {
  const pack = createPack({
    publication: {
      title: "First upload",
      accountId: 1,
      signature: "saved",
      shortName: "original_link",
    },
  });
  installStickerSmithMock({
    getState: async () => createDisconnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
    list: async () => [pack],
  });
  const { root, container } = await renderApp();
  expect(container.textContent).toContain("Resume upload");
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".project-link")?.click(),
  );
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("Resume interrupted upload");
  expect(dialog.textContent).toContain("Connect Telegram");
  expect(dialog.querySelector("input")).toBeNull();
  expect(dialog.querySelector(".locked-destination")?.textContent).toContain(
    "First upload",
  );
  expect(dialog.querySelector(".link-address")?.textContent).toContain(
    "t.me/addstickers/original_link",
  );
  await act(async () => root.unmount());
});

it("keeps starred packs at the top of their own group and restores the last edited pack", async () => {
  const list = [
    createPack({ name: "Alpha", id: "draft-a" }),
    createTelegramPack({ name: "Alpine", id: "linked-a" }),
    createPack({ name: "Zebra", id: "draft-z" }),
    createTelegramPack({ name: "Zen", id: "linked-z" }),
  ];
  installStickerSmithMock({
    getState: async () => createDisconnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
    list: async () => list,
  });
  const { root } = await renderApp();
  const click = (selector: string) =>
    act(async () =>
      document.querySelector<HTMLButtonElement>(selector)!.click(),
    );
  const names = () =>
    Array.from(
      document.querySelectorAll(".pack-label strong"),
      (element) => element.textContent,
    );
  expect(names()).toEqual(["Alpine", "Zen", "Alpha", "Zebra"]);
  await click('[aria-label="Star Zebra"]');
  await click('[aria-label="Star Zen"]');
  expect(names()).toEqual(["Zen", "Alpine", "Zebra", "Alpha"]);
  expect(document.querySelector(".pack-title")).toBeNull();
  await click('[aria-label="Local drafts"] .project-link');
  await click('[aria-label="Telegram"] .disclosure');
  expect(names()).toEqual(["Zebra", "Alpha"]);
  await act(async () => root.unmount());
  const reopened = await renderApp();
  expect(names()).toEqual(["Zen", "Alpine", "Zebra", "Alpha"]);
  expect(document.querySelector(".pack-title")?.textContent).toContain("Zebra");
  await click('[aria-label="Unstar Zebra"]');
  expect(names()).toEqual(["Zen", "Alpine", "Alpha", "Zebra"]);
  expect(
    document.querySelector('[aria-current="true"] strong')?.textContent,
  ).toBe("Zebra");
  await act(async () => reopened.root.unmount());
});

it("opens phone edits from the sidebar without starting an upload", async () => {
  const pack = createTelegramPack();
  const changed = {
    ...pack,
    telegram: { ...pack.telegram, remoteChanged: true },
  };
  installStickerSmithMock({
    getState: async () => createDisconnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
    list: async () => [changed],
  });
  const { root, container } = await renderApp();
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".pack-alert")!.click(),
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "Review Telegram update",
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "Connect Telegram",
  );
  expect(
    container.querySelector(".project-link")?.getAttribute("aria-current"),
  ).toBe("true");
  await act(async () => root.unmount());
});

async function shortcut(
  key: string,
  target: EventTarget = window,
  modifiers: KeyboardEventInit = { ctrlKey: true },
) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...modifiers,
  });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

it("reopens the sidebar by mouse and switches packs from the local command palette", async () => {
  const list = [createPack(), createTelegramPack()];
  installStickerSmithMock({
    getState: async () => createDisconnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
    list: async () => list,
  });
  const { container, root } = await renderApp();
  const click = (selector: string) =>
    act(async () =>
      container.querySelector<HTMLButtonElement>(selector)!.click(),
    );
  const sidebar = container.querySelector<HTMLElement>(".library")!;
  await click('[aria-label="Local drafts"] .project-link');
  await click('[aria-label="Hide sidebar"]');
  expect(sidebar.hidden).toBe(true);
  await click('.topbar [aria-label="Show sidebar"]');
  expect(sidebar.hidden).toBe(false);
  await shortcut("b");
  expect(sidebar.hidden).toBe(true);
  await shortcut("ㅏ", window, { ctrlKey: true, code: "KeyK" });
  expect(document.querySelector("#command-list")).not.toBeNull();
  await shortcut("k", document.activeElement!);
  expect(document.querySelector("#command-list")).toBeNull();
  await shortcut("k");
  const input = document.querySelector<HTMLInputElement>(
    ".command-input input",
  )!;
  expect(document.activeElement).toBe(input);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "https://t.me/addstickers/TELEGRAM_pack?test");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(document.querySelectorAll("#command-list [role=option]")).toHaveLength(
    1,
  );
  await shortcut("Enter", input, {});
  expect(container.querySelector(".pack-title h1")?.textContent).toBe(
    "Telegram Pack",
  );
  expect(document.querySelector("#command-list")).toBeNull();
  await act(async () => root.unmount());
});

it("undoes and redoes with Ctrl or Command Z while protecting text edits and dialogs", async () => {
  const pack = createPack();
  const undo = vi.fn();
  const redo = vi.fn();
  installStickerSmithMock({
    getState: async () => createDisconnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
    list: async () => [pack],
    get: async () => ({ pack, stickers: [], canUndo: true, canRedo: true }),
  });
  Object.assign(window.stickerSmith.packs, { undo, redo });
  const { root, container } = await renderApp();
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".project-link")!.click(),
  );
  expect(await shortcut("z")).toBe(true);
  expect(await shortcut("z", window, { metaKey: true })).toBe(true);
  expect(undo).toHaveBeenCalledWith({
    packId: pack.id,
    revision: pack.updatedAt,
  });
  expect(
    await shortcut(
      "z",
      container.querySelector('[aria-label="Search stickers"]')!,
    ),
  ).toBe(false);
  expect(await shortcut("z", container.querySelector(".library input")!)).toBe(
    false,
  );
  expect(await shortcut("z", window, { metaKey: true, shiftKey: true })).toBe(
    true,
  );
  expect(redo).toHaveBeenCalledWith({
    packId: pack.id,
    revision: pack.updatedAt,
  });
  expect(
    await shortcut("z", window, { ctrlKey: true, isComposing: true }),
  ).toBe(false);
  await shortcut("k");
  expect(await shortcut("z")).toBe(false);
  expect(undo).toHaveBeenCalledTimes(2);
  await act(async () => root.unmount());
});

it("uses Unicode names for review emoji, including variants and skin tones", async () => {
  const { emojiName } = await import("../src/renderer/components/ReviewValue");
  expect(emojiName("🐈")).toBe("cat");
  expect(emojiName("🏔")).toBe(emojiName("🏔️"));
  expect(emojiName("👩🏽‍💻")).toBe("woman technologist, medium skin tone");
  expect(emojiName("Title")).toBeUndefined();
});

it("reveals the sticker blocking publication and confirms deletion before changing the pack", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(max-width: 940px)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const pack = createPack();
  const stickers = ["tagged", "untagged"].map((id, order) => ({
    id,
    order,
    packId: pack.id,
    relativePath: id + ".webm",
    absolutePath: "/tmp/" + id + ".webm",
    originalFileName: id + ".mp4",
    emojiList: order ? [] : ["⭐"],
    sha256: null,
    sizeBytes: 1,
    importedAt: pack.createdAt,
    updatedAt: pack.updatedAt,
  }));
  installStickerSmithMock({
    getState: async () => createDisconnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
    list: async () => [pack],
    get: async () => ({ pack, stickers }),
  });
  const { root, container } = await renderApp();
  const click = (text: string) =>
    act(async () => {
      [...document.querySelectorAll("button")]
        .find((b) => b.textContent?.includes(text))!
        .click();
    });
  await click("Sample Pack");
  const search = container.querySelector<HTMLInputElement>(
    '[aria-label="Search stickers"]',
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(search, "⭐");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await shortcut("Enter", search, {});
  expect(document.activeElement).toBe(container.querySelector(".still"));
  expect(document.activeElement?.getAttribute("aria-label")).toContain("star");
  await click("Review for Telegram");
  expect(document.querySelector(".remove-copy")).toBeNull();
  await click("Show first affected sticker");
  const sidebar = container.querySelector<HTMLElement>(".library")!;
  expect(sidebar.hidden).toBe(true);
  expect(container.querySelector(".inspector")).not.toBeNull();
  await shortcut("i");
  expect(sidebar.hidden).toBe(false);
  await shortcut("i");
  await shortcut("b");
  expect(sidebar.hidden).toBe(false);
  expect(container.querySelector(".inspector")).toBeNull();
  expect(search.value).toBe("");
  expect(container.querySelector(".filter")?.textContent).toContain(
    "Incomplete (1)",
  );
  const card = container.querySelector('.still[aria-pressed="true"]')!;
  expect(card.getAttribute("aria-label")).toContain("untagged.mp4");
  await click("Show pack order");
  expect(container.querySelectorAll(".still")).toHaveLength(2);
  expect(card.getAttribute("aria-pressed")).toBe("true");
  expect(await shortcut("Backspace", card, {})).toBe(true);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "Delete",
  );
  expect(await shortcut("Delete", card, {})).toBe(false);
  await act(async () => root.unmount());
});

it("keeps shortcut help out of search, blocks oversize publication and reveals the whole group", async () => {
  const pack = createPack();
  const stickers = [1, 270, 300].map((kb, order) => ({
    id: "item" + order,
    order,
    packId: pack.id,
    relativePath: order + ".webm",
    absolutePath: "/tmp/" + order + ".webm",
    emojiList: ["🌲"],
    sha256: null,
    sizeBytes: kb * 1024,
    importedAt: pack.createdAt,
    updatedAt: pack.updatedAt,
  }));
  installStickerSmithMock({
    getState: async () => createConnectedTelegramState(),
    syncOwnedPacks: vi.fn(),
    list: async () => [pack],
    get: async () => ({ pack, stickers }),
  });
  const { root, container } = await renderApp();
  const click = (text: string) =>
    act(async () => {
      [...document.querySelectorAll("button")]
        .find((b) => b.textContent?.includes(text))!
        .click();
    });
  await click("Sample Pack");
  expect(
    await shortcut(
      "?",
      container.querySelector('[aria-label="Search stickers"]')!,
      { shiftKey: true },
    ),
  ).toBe(false);
  expect(await shortcut("?", window, { shiftKey: true })).toBe(true);
  expect(document.querySelector("#guide-title")?.textContent).toBe(
    "Keyboard shortcuts",
  );
  await click("Esc");
  expect(await shortcut("Delete", window, {})).toBe(false);
  expect(
    await shortcut(
      "Backspace",
      container.querySelector("input[type=range]")!,
      {},
    ),
  ).toBe(false);
  const input = container.querySelector('[aria-label="Search stickers"]')!;
  expect(await shortcut("i", input)).toBe(true);
  expect(container.querySelector(".inspector")).toBeNull();
  await click("Review for Telegram");
  expect(document.querySelector(".destination")?.textContent).toContain(
    "2 files exceed",
  );
  expect(
    document.querySelector<HTMLButtonElement>(".confirmation button")!.disabled,
  ).toBe(true);
  await click("Show first affected sticker");
  expect(container.querySelector(".filter")?.textContent).toContain(
    "Too large (2)",
  );
  expect(container.querySelectorAll(".still")).toHaveLength(2);
  await act(async () => root.unmount());
});
