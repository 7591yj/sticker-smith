import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import Box from "@mui/material/Box";
import type { StickerItem, StickerPackDetails } from "@sticker-smith/shared";
import { appTokens } from "../../theme/appTokens";
import { canSharePreview } from "./emojiReview/agentRequest";
import { AgentFillResult, type AgentFill } from "./emojiReview/AgentFillResult";
import { StickerBrowser } from "./stickerList/StickerBrowser";

const EmojiReviewDialog = lazy(() => import("./emojiReview/EmojiReviewDialog"));
const AutoFillDialog = lazy(() => import("./emojiReview/AutoFillDialog"));
const EmojiPickerDialog = lazy(() =>
  import("./EmojiPickerDialog").then((module) => ({
    default: module.EmojiPickerDialog,
  })),
);
import { DeleteStickersDialog } from "./stickerList/DeleteStickersDialog";
import { StickerContextMenu } from "./stickerList/StickerContextMenu";
import { StickerInspector } from "./stickerList/StickerInspector";
import {
  StickerToolbar,
  StickerToolbarNotice,
} from "./stickerList/StickerToolbar";
import {
  useEmojiConfirm,
  useStickerContextMenu,
  useStickerData,
  useStickerSelection,
} from "./stickerList/useStickerSelection";
import { useStickerKeyboardShortcuts } from "./stickerList/useStickerKeyboardShortcuts";
import {
  filterAndSortStickers,
  getContextStickers,
  initialEmojiSelection,
  summarizeFilterCounts,
} from "./stickerList/stickerUtils";
import type {
  StickerContextMenuState,
  StickerFilter,
  StickerSort,
} from "./stickerList/types";

interface Props {
  revision?: string;
  packId: string;
  stickers: StickerItem[];
  iconStickerId: string | null;
  toolbarNotice?: string | null;
  refreshDetails: () => Promise<StickerPackDetails>;
  refreshPacks: () => Promise<unknown>;
}

export function StickerList({
  revision,
  packId,
  stickers,
  iconStickerId,
  toolbarNotice,
  refreshDetails,
  refreshPacks,
}: Props) {
  const [review, setReview] = useState<{
    packId: string;
    selectedIds: string[];
    fillRevision?: string;
  }>();
  const [filled, setFilled] = useState<AgentFill>();
  const data = useStickerData(stickers, iconStickerId);
  const [contextMenu, setContextMenu] = useState<StickerContextMenuState>(null);
  const [emojiEditStickerIds, setEmojiEditStickerIds] = useState<
    string[] | null
  >(null);
  const [deleteStickerIds, setDeleteStickerIds] = useState<string[] | null>(
    null,
  );
  const [filter, setFilter] = useState<StickerFilter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<StickerSort>("index");

  const visibleStickers = useMemo(() => {
    if (filled?.packId === packId) {
      const ids = new Set(filled.selectedIds);
      return data.sortedStickers.filter((s) => ids.has(s.id));
    }
    return filterAndSortStickers(data.sortedStickers, filter, query, sort);
  }, [data.sortedStickers, filter, query, sort, filled, packId]);
  const visibleStickerIds = useMemo(
    () => visibleStickers.map((sticker) => sticker.id),
    [visibleStickers],
  );
  const selection = useStickerSelection(packId, visibleStickerIds);
  const selectedStickers = useMemo(
    () =>
      selection.selectedStickerIds
        .map((stickerId) => data.stickerById.get(stickerId))
        .filter((sticker): sticker is StickerItem => sticker !== undefined),
    [data.stickerById, selection.selectedStickerIds],
  );
  const shareable = useMemo(
    () => selectedStickers.filter(canSharePreview).map((s) => s.id),
    [selectedStickers],
  );
  const reviewStickers = useMemo(() => {
    if (!review?.fillRevision) return visibleStickers;
    const ids = new Set(review.selectedIds);
    return visibleStickers.filter((s) => ids.has(s.id));
  }, [review, visibleStickers]);
  const filterCounts = useMemo(
    () => summarizeFilterCounts(data.sortedStickers),
    [data.sortedStickers],
  );
  const contextStickers = getContextStickers(contextMenu, data.stickerById);

  useEffect(() => {
    setContextMenu(null);
    setReview(undefined);
    setFilled(undefined);
  }, [packId]);

  useStickerKeyboardShortcuts({
    selectedStickerIds: selection.selectedStickerIds,
    visibleStickerIds,
    setSelectedStickerIds: selection.setSelectedStickerIds,
    setSelectionAnchorId: selection.setSelectionAnchorId,
  });

  const handleContextMenu = useStickerContextMenu(
    selection.selectedStickerIds,
    selection.selectOnly,
    setContextMenu,
  );
  const handleCloseContextMenu = useCallback(() => setContextMenu(null), []);
  const handleEmojiConfirm = useEmojiConfirm({
    packId,
    refreshDetails,
    emojiEditStickerIds,
    selection,
    setEmojiEditStickerIds,
  });
  const handleDeleteConfirm = useCallback(
    async (stickerIds: string[]) => {
      await window.stickerSmith.stickers.deleteMany({ packId, stickerIds });
      selection.setSelectedStickerIds([]);
      selection.setSelectionAnchorId(null);
      setDeleteStickerIds(null);
      await Promise.all([refreshDetails(), refreshPacks()]);
    },
    [packId, refreshDetails, refreshPacks, selection],
  );

  return (
    <>
      <Box
        sx={{
          px: appTokens.layout.spacing.panelPaddingX,
          pt: 1.25,
          pb: 1.5,
          display: "flex",
          flexDirection: "column",
          gap: 1.25,
          minHeight: 0,
        }}
      >
        {filled?.packId === packId ? (
          <AgentFillResult
            result={filled}
            stickers={data.stickerById}
            refreshDetails={refreshDetails}
            onClose={() => setFilled(undefined)}
          />
        ) : toolbarNotice ? (
          <StickerToolbarNotice message={toolbarNotice} />
        ) : (
          <StickerToolbar
            onReview={() =>
              setReview({
                packId,
                selectedIds: selection.selectedStickerIds,
              })
            }
            fillCount={revision ? shareable.length : 0}
            onAutoFill={() =>
              setReview({
                packId,
                selectedIds: shareable,
                fillRevision: revision,
              })
            }
            filter={filter}
            setFilter={setFilter}
            query={query}
            setQuery={setQuery}
            sort={sort}
            setSort={setSort}
            filterCounts={filterCounts}
            visibleCount={visibleStickers.length}
            selectedStickerIds={selection.selectedStickerIds}
            totalCount={data.sortedStickers.length}
            selectableStickerIds={visibleStickerIds}
            setSelectedStickerIds={selection.setSelectedStickerIds}
            setSelectionAnchorId={selection.setSelectionAnchorId}
          />
        )}
      </Box>
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          px: appTokens.layout.spacing.panelPaddingX,
        }}
      >
        <Box
          sx={{
            height: "100%",
            minHeight: 0,
            display: "grid",
            gridTemplateColumns: { xs: "1fr", lg: "minmax(0, 1fr) 300px" },
            overflow: "hidden",
          }}
        >
          <StickerBrowser
            stickers={visibleStickers}
            iconStickerId={iconStickerId}
            selectedStickerIds={selection.selectedStickerIds}
            selectOnly={selection.selectOnly}
            onStickerClick={selection.handleStickerClick}
            onContextMenu={handleContextMenu}
            setEmojiEditStickerIds={setEmojiEditStickerIds}
          />
          <StickerInspector
            selectedStickers={selectedStickers}
            onEditEmoji={() => {
              if (selection.selectedStickerIds.length > 0) {
                setEmojiEditStickerIds(selection.selectedStickerIds);
              }
            }}
            onDelete={() => setDeleteStickerIds(selection.selectedStickerIds)}
          />
        </Box>
      </Box>
      <StickerContextMenu
        contextMenu={contextMenu}
        contextStickers={contextStickers}
        onClose={handleCloseContextMenu}
        onDeleteStickers={setDeleteStickerIds}
        setEmojiEditStickerIds={setEmojiEditStickerIds}
      />
      <DeleteStickersDialog
        stickerIds={deleteStickerIds}
        remoteCount={
          stickers.filter(
            (item) => item.telegram && deleteStickerIds?.includes(item.id),
          ).length
        }
        onClose={() => setDeleteStickerIds(null)}
        onConfirm={handleDeleteConfirm}
      />
      {review?.packId === packId && (
        <Suspense fallback={null}>
          {review.fillRevision ? (
            review.fillRevision === revision && (
              <AutoFillDialog
                packId={packId}
                revision={review.fillRevision}
                targets={reviewStickers}
                allStickers={stickers}
                onClose={() => setReview(undefined)}
                onFilled={(result) => {
                  setReview(undefined);
                  selection.setSelectedStickerIds([]);
                  selection.setSelectionAnchorId(null);
                  const batch = { ...result, selectedIds: review.selectedIds };
                  setFilled(batch);
                  void refreshDetails().catch(() => {
                    setFilled((current) =>
                      current === batch
                        ? { ...batch, refreshFailed: true }
                        : current,
                    );
                  });
                }}
              />
            )
          ) : (
            <EmojiReviewDialog
              packId={packId}
              revision={revision}
              allStickers={stickers}
              stickers={reviewStickers}
              selectedIds={review.selectedIds}
              refreshDetails={refreshDetails}
              onClose={() => setReview(undefined)}
            />
          )}
        </Suspense>
      )}
      {emojiEditStickerIds ? (
        <Suspense fallback={null}>
          <EmojiPickerDialog
            open
            title={
              emojiEditStickerIds.length === 1
                ? appTokens.copy.dialogs.editEmojis
                : appTokens.copy.dialogs.editSelectedEmojis
            }
            initialEmojis={initialEmojiSelection(
              emojiEditStickerIds,
              data.stickerById,
            )}
            onConfirm={handleEmojiConfirm}
            onClose={() => setEmojiEditStickerIds(null)}
          />
        </Suspense>
      ) : null}
    </>
  );
}
