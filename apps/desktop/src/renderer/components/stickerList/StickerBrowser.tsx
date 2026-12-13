import { memo, useCallback, useMemo, type Dispatch, type MouseEvent, type SetStateAction } from "react";
import type { StickerItem } from "@sticker-smith/shared";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { appTokens } from "../../../theme/appTokens";
import { browserGridContainerSx } from "../browserStyles";
import { BrowserGalleryCard, FilePreview } from "../fileBrowser";
import {
  buildStickerMetadata,
  buildStickerOverlay,
  buildStickerTitle,
} from "../browserItemUtils";

const contentsGridContainerSx = {
  ...browserGridContainerSx,
  px: 0,
  gap: 0.6,
  gridTemplateColumns: {
    xs: "repeat(auto-fill, minmax(88px, 1fr))",
    xl: "repeat(7, minmax(0, 1fr))",
  },
} as const;

const StickerCard = memo(function StickerCard({
  sticker,
  isPinned,
  selected,
  onStickerClick,
  onContextMenu,
  onEditEmoji,
}: {
  sticker: StickerItem;
  isPinned: boolean;
  selected: boolean;
  onStickerClick: (
    event: MouseEvent<HTMLDivElement>,
    sticker: StickerItem,
  ) => void;
  onContextMenu: (event: MouseEvent, sticker: StickerItem) => void;
  onEditEmoji: (stickerId: string) => void;
}) {
  const handleClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => onStickerClick(event, sticker),
    [onStickerClick, sticker],
  );
  const handleDoubleClick = useCallback(
    () => onEditEmoji(sticker.id),
    [onEditEmoji, sticker.id],
  );
  const handleContextMenu = useCallback(
    (event: MouseEvent) => onContextMenu(event, sticker),
    [onContextMenu, sticker],
  );
  const handleChipClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      event.stopPropagation();
      onEditEmoji(sticker.id);
    },
    [onEditEmoji, sticker.id],
  );

  return (
    <BrowserGalleryCard
      title={buildStickerTitle(sticker)}
      label={null}
      overlay={buildStickerOverlay(sticker)}
      isPinned={isPinned}
      selected={selected}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
      preview={
        <FilePreview
          absolutePath={sticker.absolutePath}
          downloadState={sticker.downloadState}
          relativePath={sticker.relativePath}
        />
      }
      metadata={buildStickerMetadata(sticker, handleChipClick)}
    />
  );
});

export function StickerBrowser({
  stickers,
  iconStickerId,
  selectedStickerIds,
  selectOnly,
  onStickerClick,
  onContextMenu,
  setEmojiEditStickerIds,
}: {
  stickers: StickerItem[];
  iconStickerId: string | null;
  selectedStickerIds: string[];
  selectOnly: (stickerId: string) => void;
  onStickerClick: (
    event: MouseEvent<HTMLDivElement>,
    sticker: StickerItem,
  ) => void;
  onContextMenu: (event: MouseEvent, sticker: StickerItem) => void;
  setEmojiEditStickerIds: Dispatch<SetStateAction<string[] | null>>;
}) {
  const selectedSet = useMemo(
    () => new Set(selectedStickerIds),
    [selectedStickerIds],
  );
  const handleEditEmoji = useCallback(
    (stickerId: string) => {
      selectOnly(stickerId);
      setEmojiEditStickerIds([stickerId]);
    },
    [selectOnly, setEmojiEditStickerIds],
  );

  return (
    <Box sx={{ minHeight: 0, overflowY: "auto", p: 0.75 }}>
      {stickers.length === 0 ? (
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{
            px: 2.5,
            py: 3,
            fontSize: appTokens.typography.fontSizes.bodyDefault,
          }}
        >
          {appTokens.copy.emptyStates.noStickers}
        </Typography>
      ) : (
        <Box sx={contentsGridContainerSx}>
          {stickers.map((sticker) => (
            <StickerCard
              key={sticker.id}
              sticker={sticker}
              isPinned={sticker.id === iconStickerId}
              selected={selectedSet.has(sticker.id)}
              onStickerClick={onStickerClick}
              onContextMenu={onContextMenu}
              onEditEmoji={handleEditEmoji}
            />
          ))}
        </Box>
      )}
    </Box>
  );
}
