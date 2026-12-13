import { useState } from "react";
import LowPriority from "@mui/icons-material/LowPriority";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
} from "@mui/material";

export function MoveDialog({
  count,
  total,
  initial,
  onClose,
  onMove,
}: {
  count: number;
  total: number;
  initial: number;
  onClose: () => void;
  onMove: (index: number) => void;
}) {
  const [value, setValue] = useState(String(initial));
  const last = total - count + 1;
  const position = Number(value);
  const valid = Number.isInteger(position) && position >= 1 && position <= last;
  return (
    <Dialog
      open
      onClose={onClose}
      maxWidth={false}
      slotProps={{ paper: { className: "move-editor" } }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) onMove(position - 1);
        }}
      >
        <DialogTitle>
          <LowPriority />
          {count === 1
            ? "Move sticker"
            : "Move " + count + " stickers together"}
        </DialogTitle>
        <DialogContent>
          <div className="position-controls">
            <Button
              color="inherit"
              variant="outlined"
              size="small"
              onClick={() => setValue("1")}
            >
              First
            </Button>
            <TextField
              label={count === 1 ? "Position" : "Starting position"}
              fullWidth
              autoFocus
              size="small"
              type="number"
              value={value}
              slotProps={{ htmlInput: { min: 1, max: last } }}
              onFocus={(event) => event.target.select()}
              onChange={(event) => setValue(event.target.value)}
            />
            <Button
              color="inherit"
              variant="outlined"
              size="small"
              onClick={() => setValue(String(last))}
            >
              Last
            </Button>
          </div>
          <p role="status">
            {valid
              ? (count === 1
                  ? "Position " + position
                  : "Positions " + position + "–" + (position + count - 1)) +
                " of " +
                total
              : "Choose a position from 1 to " + last + "."}
          </p>
        </DialogContent>
        <DialogActions>
          <Button size="small" color="inherit" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="small"
            type="submit"
            variant="contained"
            disabled={!valid}
          >
            Move
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
