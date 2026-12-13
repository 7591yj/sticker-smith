import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FilePreview } from "../src/renderer/components/fileBrowser";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("mounts stills only, plays on sustained focus and stops at blur or a hidden window", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = () =>
    act(() =>
      root.render(
        <FilePreview absolutePath="/tmp/1.webm" relativePath="1.webm" />,
      ),
    );
  render();
  const preview = container.querySelector("[tabindex]")!;
  const focus = () =>
    act(() => {
      preview.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
  const blur = () =>
    act(() => {
      preview.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
  expect(container.querySelector("img")?.src).toContain("&poster");
  focus();
  blur();
  act(() => {
    vi.advanceTimersByTime(200);
  });
  expect(container.querySelector("video")).toBeNull();
  focus();
  act(() => {
    vi.advanceTimersByTime(200);
  });
  expect(container.querySelector("video")?.autoplay).toBe(true);
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(container.querySelector("video")).toBeNull();
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  focus();
  act(() => {
    vi.advanceTimersByTime(200);
  });
  expect(container.querySelector("video")).toBeNull();
  act(() => {
    preview.dispatchEvent(
      new KeyboardEvent("keydown", { key: " ", bubbles: true }),
    );
  });
  expect(container.querySelector("video")).not.toBeNull();
  blur();
  expect(container.querySelector("video")).toBeNull();
  act(() => root.unmount());
});
