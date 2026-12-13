import EmojiPicker, {
  EmojiStyle,
  SkinTonePickerLocation,
  SuggestionMode,
  Theme,
} from "emoji-picker-react";
import Close from "@mui/icons-material/Close";
import DialogContent from "@mui/material/DialogContent";
import { emojiName } from "../ReviewValue";
import { useEmojiPickerStyle } from "./emojiPickerStyles";
import { MAX_EMOJI_SELECTION, type ToggleEmoji } from "./types";

export function EmojiPickerDialogBody({
  selectedEmojis,
  toggleEmoji,
}: {
  selectedEmojis: string[];
  toggleEmoji: ToggleEmoji;
}) {
  const emojiPickerStyle = useEmojiPickerStyle();
  const selectedButtons = selectedEmojis.map((glyph) => {
    const code = Array.from(glyph, (char) =>
      char.codePointAt(0)?.toString(16),
    ).join("-");
    return `& .EmojiPickerReact button[data-unified="${code}"]`;
  });
  return (
    <DialogContent
      sx={
        selectedButtons.length
          ? {
              [selectedButtons.join(", ")]: {
                background: "var(--selected)",
                boxShadow: "inset 0 0 0 1px var(--blue)",
                borderRadius: "5px",
              },
            }
          : undefined
      }
    >
      <div className="emoji-tray">
        <div className="emoji-selection">
          {selectedEmojis.length ? (
            selectedEmojis.map((emoji) => (
              <button
                key={emoji}
                aria-label={"Remove " + (emojiName(emoji) ?? emoji)}
                onClick={() => toggleEmoji(emoji)}
              >
                {emoji}
                <Close />
              </button>
            ))
          ) : (
            <span>Choose emoji below</span>
          )}
        </div>
        <span role="status" aria-label="Selected emoji" className="emoji-count">
          {selectedEmojis.length} / {MAX_EMOJI_SELECTION}
        </span>
      </div>
      <EmojiPicker
        width="100%"
        height="clamp(240px, 100vh - 244px, 358px)"
        emojiStyle={EmojiStyle.NATIVE}
        emojiVersion="15.0"
        theme={Theme.DARK}
        style={emojiPickerStyle}
        previewConfig={{ showPreview: false }}
        skinTonePickerLocation={SkinTonePickerLocation.SEARCH}
        suggestedEmojisMode={SuggestionMode.RECENT}
        onEmojiClick={({ emoji }) => toggleEmoji(emoji)}
      />
    </DialogContent>
  );
}
