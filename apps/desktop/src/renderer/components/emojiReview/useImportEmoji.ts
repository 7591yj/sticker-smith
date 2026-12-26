import { useCallback, useEffect, useRef, useState } from "react";
import type { StickerPackDetails } from "@sticker-smith/shared";
import type { LibraryProps } from "../library/types";
import {
  importBatch,
  suggestAfterImport,
  type ImportBatch,
} from "./importSuggestions";
import {
  onImportSourceChange,
  readImportPreference,
} from "./importPreferences";
import { waitForManualEdits } from "./manualEditing";
import { canSharePreview } from "./agentRequest";

export function useImportEmoji({
  refreshDetails,
  refreshPacks,
}: Pick<LibraryProps, "refreshDetails" | "refreshPacks">) {
  const [queue, setQueue] = useState<ImportBatch[]>([]);
  const [notice, setNotice] = useState("");
  const [completed, setCompleted] = useState(0);
  const batch = queue[0];
  const active = useRef<AbortController | null>(null);
  const [saving, setSaving] = useState(false);

  const enqueue = useCallback((details: StickerPackDetails, ids?: string[]) => {
    const next = importBatch(details, ids);
    if (next) setQueue((current) => [...current, next]);
  }, []);

  const finish = useCallback(() => {
    setQueue((current) => (current[0] === batch ? current.slice(1) : current));
    setSaving(false);
    setCompleted(0);
  }, [batch]);

  useEffect(
    () =>
      onImportSourceChange(() => {
        active.current?.abort();
        setQueue([]);
        setCompleted(0);
        setNotice("");
        setSaving(false);
      }),
    [],
  );

  // Only one inference request runs at a time. A second import can finish
  // conversion while the first pack is still being tagged.
  useEffect(() => {
    if (!batch) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const packId = batch.details.pack.id;
    setNotice("");
    async function run(request: ImportBatch) {
      await waitForManualEdits(packId, signal);
      const hashes = new Map(request.stickers.map((s) => [s.id, s.sha256]));
      const details =
        request.subset && request.preference.source !== "local"
          ? await window.stickerSmith.packs.get(packId, [...hashes.keys()])
          : await window.stickerSmith.packs.get(packId);
      signal.throwIfAborted();
      const preference = readImportPreference();
      if (
        preference.source !== request.preference.source ||
        details.pack.publication ||
        details.pack.telegram?.inFlight
      )
        return;
      const stickers = details.stickers.filter(
        (s) => hashes.get(s.id) === s.sha256 && canSharePreview(s),
      );
      if (!stickers.length) return;
      const { assignments, notice } = await suggestAfterImport(
        { ...request, stickers, details },
        signal,
        setCompleted,
      );
      signal.throwIfAborted();
      if (assignments.length) {
        await waitForManualEdits(packId, signal);
        signal.throwIfAborted();
        active.current = null;
        setSaving(true);
        await window.stickerSmith.stickers.fillEmptyEmojis({
          packId,
          assignments,
        });
        await Promise.all([refreshDetails(packId), refreshPacks()]);
      }
      if (!signal.aborted) setNotice(notice);
    }
    void run(batch)
      .catch(() => {
        if (!signal.aborted)
          setNotice(
            "Couldn’t finish automatic tagging. Check the gallery for missing emoji.",
          );
      })
      .finally(() => {
        if (!signal.aborted) finish();
      });
    return () => {
      active.current = null;
      controller.abort();
    };
  }, [batch, finish, refreshDetails, refreshPacks]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  function cancel() {
    if (!active.current) return;
    active.current.abort();
    finish();
  }

  return {
    enqueue,
    batch,
    completed,
    notice,
    cancel: saving ? undefined : cancel,
  };
}
