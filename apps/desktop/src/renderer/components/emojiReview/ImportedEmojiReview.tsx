import { lazy, Suspense, useEffect, useState } from "react";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogTitle from "@mui/material/DialogTitle";
import DialogActions from "@mui/material/DialogActions";
import LinearProgress from "@mui/material/LinearProgress";
import {
  suggestAfterImport,
  type ImportBatch,
  type ImportSuggestions,
} from "./importSuggestions";

const EmojiReviewDialog = lazy(() => import("./EmojiReviewDialog"));

export function ImportedEmojiReview({
  batch,
  onClose,
  refreshDetails,
}: {
  batch: ImportBatch;
  onClose: () => void;
  refreshDetails: (id: string) => Promise<unknown>;
}) {
  const [completed, setCompleted] = useState(0);
  const [results, setResults] = useState<ImportSuggestions>();
  const {
    stickers,
    details: { pack, stickers: allStickers },
  } = batch;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function run() {
      // Allow a development StrictMode remount to cancel before inference.
      await Promise.resolve();
      if (signal.aborted) return;
      try {
        const choices = await suggestAfterImport(batch, signal, setCompleted);
        if (!signal.aborted) setResults(choices);
      } catch {
        if (!signal.aborted)
          setResults({
            notice: "Automatic selection failed. Choose emoji manually.",
            suggestions: new Map(),
          });
      }
    }
    void run();
    return () => controller.abort();
  }, [batch]);
  const loading = (
    <Dialog
      open
      onClose={onClose}
      slotProps={{ paper: { className: "emoji-review complete" } }}
    >
      <DialogTitle>
        Choosing emoji for {stickers.length}{" "}
        {stickers.length === 1 ? "sticker" : "stickers"}…
      </DialogTitle>
      <LinearProgress
        aria-label="Choosing emoji"
        variant={completed ? "determinate" : "indeterminate"}
        value={(100 * completed) / stickers.length}
      />
      {batch.preference.source !== "local" && (
        <p className="review-note">
          Cancel stops remaining requests. Previews already sent can’t be
          recalled.
        </p>
      )}
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
      </DialogActions>
    </Dialog>
  );
  if (!results) return loading;
  return (
    <Suspense fallback={loading}>
      <EmojiReviewDialog
        packId={pack.id}
        revision={pack.updatedAt}
        stickers={stickers}
        allStickers={allStickers}
        imported={results}
        onClose={onClose}
        refreshDetails={() => refreshDetails(pack.id)}
      />
    </Suspense>
  );
}
