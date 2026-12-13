import Dialog from "@mui/material/Dialog";
import DialogTitle from "@mui/material/DialogTitle";
import AddReactionOutlined from "@mui/icons-material/AddReactionOutlined";
import { EmojiPickerDialogActions } from "./emojiPicker/EmojiPickerDialogActions";
import { EmojiPickerDialogBody } from "./emojiPicker/EmojiPickerDialogBody";
import { EmojiPickerDialogGlobalStyles } from "./emojiPicker/emojiPickerStyles";
import type { EmojiPickerDialogProps } from "./emojiPicker/types";
import { useSelectedEmojis } from "./emojiPicker/useSelectedEmojis";

export function EmojiPickerDialog({
  open,
  title,
  count = 1,
  initialEmojis,
  onConfirm,
  onClose,
}: EmojiPickerDialogProps) {
  const {
    clearSelection,
    confirmSelection,
    selectedEmojis,
    submitting,
    toggleEmoji,
  } = useSelectedEmojis({ initialEmojis, onConfirm, open });

  return (
    <>
      <EmojiPickerDialogGlobalStyles />
      <Dialog
        open={open}
        onClose={submitting ? undefined : onClose}
        maxWidth={false}
        slotProps={{ paper: { className: "emoji-editor" } }}
      >
        <DialogTitle>
          <AddReactionOutlined /> <span>{title}</span>
        </DialogTitle>
        <EmojiPickerDialogBody
          selectedEmojis={selectedEmojis}
          toggleEmoji={toggleEmoji}
        />
        <EmojiPickerDialogActions
          count={count}
          canClear={selectedEmojis.length > 0}
          clearSelection={clearSelection}
          confirmSelection={confirmSelection}
          onClose={onClose}
          submitting={submitting}
        />
      </Dialog>
    </>
  );
}
