import { useLayoutEffect } from "react";

// Dialogs and the import queue share a renderer. Hold automatic writes until
// the last editor closes so a refresh cannot remove its staged choices.
const editors = new Map<string, Set<Promise<void>>>();

export function useManualEmojiEdit(packId: string, open: boolean) {
  useLayoutEffect(() => {
    if (!open) return;
    let resolve = () => {};
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    const pending = editors.get(packId) ?? new Set<Promise<void>>();
    pending.add(promise);
    editors.set(packId, pending);
    return () => {
      pending.delete(promise);
      if (!pending.size) editors.delete(packId);
      resolve();
    };
  }, [open, packId]);
}

export async function waitForManualEdits(packId: string, signal: AbortSignal) {
  while (true) {
    signal.throwIfAborted();
    const pending = editors.get(packId);
    if (!pending) return;
    await Promise.all(pending);
  }
}
