import { useState } from "react";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import type {
  AutoFillResult,
  FillEmptyEmojisInput,
  StickerItem,
} from "@sticker-smith/shared";

export type AgentFill = FillEmptyEmojisInput & {
  selectedIds: string[];
  source?: AutoFillResult["source"];
  refreshFailed?: boolean;
};

export function AgentFillResult({
  result,
  stickers,
  onClose,
  refreshDetails,
}: {
  result: AgentFill;
  stickers: ReadonlyMap<string, StickerItem>;
  onClose: () => void;
  refreshDetails: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { packId, assignments, selectedIds } = result;
  const corrected = assignments.filter(({ stickerId, emojis }) => {
    const current = stickers.get(stickerId)?.emojiList;
    return (
      current &&
      (current.length !== emojis.length ||
        current.some((e, i) => e !== emojis[i]))
    );
  }).length;
  async function undo() {
    setBusy(true);
    try {
      await window.stickerSmith.stickers.undoEmojiFill({ packId, assignments });
      await refreshDetails();
      onClose();
    } catch {
      setError("Could not undo. Refresh the pack and try again.");
      setBusy(false);
    }
  }
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <Typography role="status" variant="body2" sx={{ flex: 1 }}>
        {result.source ?? "MCP"} ·{" "}
        {error ||
          (result.refreshFailed
            ? "Saved. Reopen the pack to refresh the gallery."
            : assignments.length
              ? `Filled ${assignments.length} of ${selectedIds.length} · ${corrected} corrected · Click an emoji to edit it.`
              : "No matches. Click a sticker’s emoji chip to add one.")}
      </Typography>
      {!!assignments.length && (
        <Button disabled={busy} size="small" onClick={undo}>
          Undo fill
        </Button>
      )}
      <Button variant="outlined" disabled={busy} size="small" onClick={onClose}>
        Done
      </Button>
    </Stack>
  );
}
