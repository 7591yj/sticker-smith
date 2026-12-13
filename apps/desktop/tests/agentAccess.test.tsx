import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import type { ReviewApi, ReviewConnection } from "@sticker-smith/shared";
import { AgentAccess } from "../src/renderer/components/AgentAccess";
import { createPack } from "./helpers";

it("separates media consent from sharing and submits only the visible Telegram review", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const pack = createPack();
  const state: ReviewConnection = {
    grants: [],
    plans: [],
    connectionId: "connection-1",
    client: "Demo client",
    attached: true,
  };
  let connected = false;
  let changed = () => {};
  const api: ReviewApi = {
    applySelection: vi.fn(),
    launchConfig: async () => ({
      command: "/test/Sticker Smith",
      args: ["--mcp"],
    }),
    state: async () => (connected ? structuredClone(state) : null),
    subscribe: (listener) => {
      changed = listener;
      return () => {};
    },
    setAccess: vi.fn(async (input) => {
      state.grants = input.access === "none" ? [] : [input];
    }),
    decline: vi.fn(),
    disconnect: vi.fn(async () => {
      connected = false;
      changed();
    }),
    approve: vi.fn(async () => {
      state.plans[0]!.status = "sent";
    }),
    inspect: async () => ({
      reviewId: "review-1",
      account: "Creator (42)",
      operation: "Update",
      previousTitle: "Previous",
      setId: "123",
      cover: "Remove",
      removals: [{ position: 3, id: "deleted", emojis: ["🍎"] }],
      stickers: [
        {
          path: "/item.webm",
          hash: "abc",
          action: "Replace",
          emojis: ["👍"],
          before: { id: "old", position: 2, emojis: ["👋"] },
        },
      ],
    }),
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  const click = async (text: string) => {
    const button = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === text,
    );
    expect(button).toBeDefined();
    await act(async () => button?.click());
  };
  await act(async () => root.render(<AgentAccess api={api} packs={[pack]} />));
  expect(document.body.textContent).not.toContain("Agent access");
  await click("Connect agent");
  expect(JSON.parse(document.querySelector("pre")!.textContent!)).toEqual({
    mcpServers: {
      "sticker-smith": { command: "/test/Sticker Smith", args: ["--mcp"] },
    },
  });
  expect(api.setAccess).not.toHaveBeenCalled();
  await act(async () => {
    connected = true;
    changed();
  });
  await click("Agent access · 0 shared");
  const writeText = vi.fn(async (_text: string) => {});
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  onTestFinished(() => {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  await act(async () =>
    document.querySelectorAll<HTMLInputElement>("input")[1].click(),
  );
  expect(api.setAccess).toHaveBeenCalledWith({
    connectionId: state.connectionId,
    packId: pack.id,
    access: "suggest",
  });
  expect(document.body.textContent).not.toContain("Allow draft edits");
  await click("Copy emoji request");
  const prompt = writeText.mock.calls[0][0];
  expect(prompt).toContain(pack.id);
  expect(prompt).toContain("preview_stickers");
  expect(prompt).toContain("suggest_emojis");
  await act(async () =>
    document.querySelector<HTMLInputElement>("input")?.click(),
  );
  await act(async () =>
    document.querySelector<HTMLInputElement>("input")?.click(),
  );
  expect(api.setAccess).toHaveBeenCalledWith({
    connectionId: state.connectionId,
    packId: pack.id,
    access: "draft",
  });
  state.plans = [
    {
      planId: "plan-1",
      packId: pack.id,
      status: "pending",
      title: "Next",
      shortName: "sample_pack",
      expiresAt: Date.now() + 60000,
    },
  ];
  await act(async () =>
    document.querySelectorAll<HTMLInputElement>("input")[1]?.click(),
  );
  expect(api.setAccess).toHaveBeenCalledWith({
    connectionId: state.connectionId,
    packId: pack.id,
    access: "media",
  });
  await click("Review");
  expect(api.approve).not.toHaveBeenCalled();
  for (const text of [
    "Creator (42)",
    "sample_pack",
    "Previous",
    "Next",
    "Remove #3",
    "Replace media",
    "#2 → #1",
    "👋",
    "👍",
  ])
    expect(document.body.textContent).toContain(text);
  await click("Approve and send to Telegram");
  expect(api.approve).toHaveBeenCalledExactlyOnceWith({
    planId: "plan-1",
    reviewId: "review-1",
  });
  expect(document.body.textContent).toContain("sent");
  expect(document.body.textContent).toContain("Demo client");
  await click("Disconnect agent");
  expect(api.disconnect).toHaveBeenCalledWith({
    connectionId: state.connectionId,
  });
  expect(document.body.textContent).not.toContain("Agent access");
});
