import { useRef, useState } from "react";
import { Alert, Box, Button } from "@mui/material";
import type { StickerPackDetails } from "@sticker-smith/shared";
import { RenameDialog } from "../RenameDialog";
import { useManualEmojiEdit } from "../emojiReview/manualEditing";
import { StickerList } from "../StickerList";
import { TelegramPublishDialog } from "../TelegramPublishDialog";
import { PackPanelHeader } from "./PackPanelHeader";
import { AddMedia } from "../ProjectLibrary";
import type { PackPanelProps } from "./types";
import type { PackPanelActions } from "./usePackPanelActions";

export function PackPanelLoaded(
  props: PackPanelProps & {
    details: StickerPackDetails;
    actions: PackPanelActions;
    renaming: boolean;
    setRenaming: (value: boolean) => void;
  },
) {
  const { details, actions, converting } = props;
  const { pack, stickers } = details;
  const [wideInspector, setWideInspector] = useState(true);
  const inspector = props.compactInspector?.open ?? wideInspector;
  const setInspector = props.compactInspector?.onChange ?? setWideInspector;
  const revealSticker = useRef<((id: string) => void) | null>(null);
  const [review, setReview] = useState(
    () => !!(pack.publication || pack.telegram?.inFlight),
  );
  useManualEmojiEdit(pack.id, review || !!props.reviewRequested);
  const locked =
    !!pack.publication || props.telegramUpdating || props.telegramPublishing;
  const unsupported = pack.telegram?.syncState === "unsupported";
  const retryIds = stickers
    .filter(
      (item) =>
        !item.telegram &&
        (item.downloadState === "failed" ||
          (item.sourceRelativePath && item.downloadState === "missing")),
    )
    .map((item) => item.id);
  const refresh = () =>
    Promise.all([props.refreshDetails(pack.id), props.refreshPacks()]);
  return (
    <Box
      sx={{
        flex: 1,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <PackPanelHeader
        {...props}
        details={details}
        inspector={inspector}
        onToggleInspector={() => setInspector(!inspector)}
        onRename={() => props.setRenaming(true)}
        onReview={() => setReview(true)}
        onRefresh={refresh}
      />
      {!converting && !locked && !!retryIds.length && (
        <div className="pack-notice" role="status">
          <span>Some local files need to be converted again.</span>
          <Button
            size="small"
            onClick={() =>
              void window.stickerSmith.conversion
                .convertSelected({ packId: pack.id, stickerIds: retryIds })
                .then(refresh)
            }
          >
            Repair media ({retryIds.length})
          </Button>
        </div>
      )}
      {pack.telegram?.lastSyncError && !unsupported && (
        <Alert severity="warning">{pack.telegram.lastSyncError}</Alert>
      )}
      {unsupported ? (
        <Alert severity="info">
          Telegram pack "{pack.name}" uses {pack.telegram?.format} stickers, and
          only video sticker packs are supported currently.
          {props.activity}
        </Alert>
      ) : !stickers.length &&
        !pack.telegram &&
        !converting &&
        !details.canUndo &&
        !details.canRedo ? (
        <div className="empty-sheet">
          <h2>Add your first stickers</h2>
          {props.activity}
          <p>Select images, videos or GIFs. Your originals stay intact.</p>
          <AddMedia
            onFiles={actions.handleImportFiles}
            onFolder={actions.handleImportDir}
          />
        </div>
      ) : (
        <Box
          inert={locked}
          sx={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            minHeight: 0,
          }}
        >
          <StickerList
            activity={props.activity}
            revealSticker={revealSticker}
            packId={pack.id}
            inspector={inspector}
            setInspector={setInspector}
            linked={!!pack.telegram}
            locked={locked}
            canUndo={details.canUndo}
            canRedo={details.canRedo}
            undoLabel={details.undoLabel}
            redoLabel={details.redoLabel}
            revision={pack.updatedAt}
            rootPath={pack.rootPath}
            stickers={stickers}
            iconStickerId={pack.iconStickerId}
            refreshDetails={() => props.refreshDetails(pack.id)}
            refreshPacks={props.refreshPacks}
          />
        </Box>
      )}
      <RenameDialog
        open={props.renaming}
        title="Rename pack"
        label="Pack name"
        initialValue={pack.name}
        onConfirm={actions.handleRename}
        onClose={() => props.setRenaming(false)}
      />
      {(review || props.reviewRequested) && (
        <TelegramPublishDialog
          {...props}
          details={details}
          refresh={refresh}
          onRevealSticker={
            locked || unsupported
              ? undefined
              : (id) => revealSticker.current?.(id)
          }
          onClose={() => {
            setReview(false);
            props.onDismissReview?.();
          }}
        />
      )}
    </Box>
  );
}
