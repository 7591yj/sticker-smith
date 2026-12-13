import Button from "@mui/material/Button";
import DialogActions from "@mui/material/DialogActions";
import { appTokens } from "../../../theme/appTokens";

export function EmojiPickerDialogActions({
  count,
  canClear,
  clearSelection,
  confirmSelection,
  onClose,
  submitting,
}: {
  count: number;
  canClear: boolean;
  clearSelection: () => void;
  confirmSelection: () => Promise<void>;
  onClose: () => void;
  submitting: boolean;
}) {
  return (
    <DialogActions>
      <Button
        size="small"
        color="inherit"
        onClick={clearSelection}
        disabled={submitting || !canClear}
      >
        Clear selection
      </Button>
      <Button
        color="inherit"
        size="small"
        onClick={onClose}
        disabled={submitting}
      >
        {appTokens.copy.actions.cancel}
      </Button>
      <Button
        size="small"
        variant="contained"
        onClick={() => void confirmSelection()}
        disabled={submitting || (count > 1 && !canClear)}
      >
        {count > 1
          ? "Apply to " + count + " stickers"
          : appTokens.copy.actions.apply}
      </Button>
    </DialogActions>
  );
}
