import { useState } from "react";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import type { FillEmptyEmojisInput } from "@sticker-smith/shared";

export type AgentFill = FillEmptyEmojisInput & {
  selectedIds: string[];
  refreshFailed?: boolean;
};

export function AgentFillResult({
  result,
  onClose,
  refreshDetails,
}: {
  result: AgentFill;
  onClose: () => void;
  refreshDetails: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { packId, assignments, selectedIds } = result;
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
        {error ||
          (result.refreshFailed
            ? "Saved. Reopen the pack to refresh the gallery."
            : assignments.length
              ? `Filled ${assignments.length} of ${selectedIds.length} · Click an emoji to edit it.`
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
