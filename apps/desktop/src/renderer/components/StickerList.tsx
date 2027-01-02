import { Alert, Button, Snackbar } from "@mui/material";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  type ReactNode,
  type Ref,
  useMemo,
  useRef,
  useState,
} from "react";
import Close from "@mui/icons-material/Close";
import LowPriority from "@mui/icons-material/LowPriority";
import { MoveDialog } from "./stickerList/MoveDialog";
import GridView from "@mui/icons-material/GridView";
import DeleteOutline from "@mui/icons-material/DeleteOutline";
import AddReactionOutlined from "@mui/icons-material/AddReactionOutlined";
import type { StickerItem, StickerPackDetails } from "@sticker-smith/shared";
import { appTokens } from "../../theme/appTokens";
import { useCommands, shortcutLabel } from "./CommandCenter";
import { FilePreview } from "./fileBrowser";
import { useManualEmojiEdit } from "./emojiReview/manualEditing";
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
import { StickerToolbar } from "./stickerList/StickerToolbar";
import {
  useEmojiConfirm,
  useStickerContextMenu,
  useStickerData,
  useStickerSelection,
} from "./stickerList/useStickerSelection";

import {
  matchesFilter,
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
  activity?: ReactNode;
  revealSticker?: Ref<(id: string) => void>;
  packId: string;
  revision: string;
  rootPath: string;
  canUndo?: boolean;
  canRedo?: boolean;
  undoLabel?: string;
  redoLabel?: string;
  locked?: boolean;
  inspector: boolean;
  setInspector: (open: boolean) => void;
  linked: boolean;
  stickers: StickerItem[];
  iconStickerId: string | null;

  refreshDetails: () => Promise<StickerPackDetails>;
  refreshPacks: () => Promise<unknown>;
}

export function StickerList({
  activity,
  revealSticker,
  packId,
  revision,
  rootPath,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  locked,
  inspector,
  setInspector,
  linked,
  stickers,
  iconStickerId,

  refreshDetails,
  refreshPacks,
}: Props) {
  const [review, setReview] = useState<{
    packId: string;
    selectedIds: string[];
    fillRevision?: string;
  }>();
  const [filled, setFilled] = useState<AgentFill>();
  const [error, setError] = useState("");
  const [size, setSize] = useState(110);
  const data = useStickerData(stickers, iconStickerId);
  const [contextMenu, setContextMenu] = useState<StickerContextMenuState>(null);
  const [emojiEditStickerIds, setEmojiEditStickerIds] = useState<
    string[] | null
  >(null);
  useManualEmojiEdit(
    packId,
    !!emojiEditStickerIds ||
      (review?.packId === packId &&
        (!review.fillRevision || review.fillRevision === revision)),
  );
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
    return filterAndSortStickers(
      data.sortedStickers,
      filter,
      query,
      sort,
      iconStickerId,
    );
  }, [data.sortedStickers, filter, query, sort, filled, packId, iconStickerId]);
  const visibleStickerIds = useMemo(
    () => visibleStickers.map((sticker) => sticker.id),
    [visibleStickers],
  );
  const selection = useStickerSelection(packId, visibleStickerIds);
  useImperativeHandle(revealSticker, () => (id) => {
    const sticker = data.stickerById.get(id);
    if (!sticker || locked) return;
    setQuery("");
    setFilled(undefined);
    setFilter(
      (["failed", "draft", "oversized"] as const).find((option) =>
        matchesFilter(sticker, option, iconStickerId),
      ) ?? "all",
    );
    selection.selectOnly(id);
    setInspector(true);
    focusSelectedSticker();
  });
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
    () => summarizeFilterCounts(data.sortedStickers, iconStickerId),
    [data.sortedStickers, iconStickerId],
  );
  const contextStickers = getContextStickers(contextMenu, data.stickerById);

  useEffect(() => {
    setContextMenu(null);
    setReview(undefined);
    setFilled(undefined);
  }, [packId]);

  const handleContextMenu = useStickerContextMenu(
    selection.selectedStickerIds,
    selection.selectOnly,
    setContextMenu,
  );
  const handleCloseContextMenu = useCallback(() => setContextMenu(null), []);
  const refresh = useCallback(async () => {
    const [details] = await Promise.all([refreshDetails(), refreshPacks()]);
    return details;
  }, [refreshDetails, refreshPacks]);
  function showPackOrder() {
    setQuery("");
    setFilter("all");
    setSort("index");
    focusSelectedSticker();
  }
  function focusSelectedSticker() {
    requestAnimationFrame(() => {
      const card = document.querySelector<HTMLButtonElement>(
        '.still[aria-pressed="true"]',
      );
      card?.scrollIntoView?.({ block: "nearest" });
      card?.focus({ preventScroll: true });
    });
  }
  const canMove =
    !filled && filter === "all" && sort === "index" && !query.trim();
  const run = async (action: () => Promise<unknown>) => {
    try {
      setError("");
      await action();
      await refresh();
    } catch (e) {
      setError(String(e));
    }
  };
  const moving = useRef(false);
  const [movingTo, setMovingTo] = useState(false);
  function move(stickerIds: string[], index: number) {
    if (!canMove || moving.current || !stickerIds.length) return;
    const group = new Set(stickerIds);
    const ordered = visibleStickerIds.filter((id) => group.has(id));
    if (
      ordered.length !== stickerIds.length ||
      ordered.every((id, i) => visibleStickerIds[index + i] === id)
    )
      return;
    const beforeStickerId =
      visibleStickerIds.filter((id) => !group.has(id))[index] ?? null;
    moving.current = true;
    const focused = document.activeElement;
    selection.setSelectedStickerIds(ordered);
    if (ordered.length === 1) selection.setSelectionAnchorId(ordered[0]!);
    void run(() =>
      window.stickerSmith.stickers.reorder({
        packId,
        ...(ordered.length === 1
          ? { stickerId: ordered[0]! }
          : { stickerIds: ordered }),
        beforeStickerId,
      }),
    ).finally(() => {
      moving.current = false;
      if (
        focused instanceof HTMLElement &&
        focused.matches(".still") &&
        focused.isConnected
      ) {
        if (document.activeElement === document.body) focused.focus();
        focused.scrollIntoView?.({ block: "nearest" });
      } else focusSelectedSticker();
    });
  }
  const handleEmojiConfirm = useEmojiConfirm({
    packId,
    refreshDetails: refresh,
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

  const ids = selection.selectedStickerIds;
  const single =
    selectedStickers.length === 1 ? selectedStickers[0] : undefined;

  const allSelected = ids.length > 0 && ids.length === visibleStickerIds.length;
  const canPosition = canMove && !!ids.length && !allSelected;
  const clear = () => {
    selection.setSelectedStickerIds([]);
    selection.setSelectionAnchorId(null);
  };
  const editEmoji = () => setEmojiEditStickerIds(ids);
  const search = useRef<HTMLInputElement>(null);
  function focusSearchResult() {
    const first = visibleStickerIds[0];
    if (!first) return;
    selection.selectOnly(first);
    document.querySelector<HTMLButtonElement>(".contact-sheet .still")?.focus();
  }
  const [notice, setNotice] = useState("");
  const [restoring, setRestoring] = useState(false);
  function historyAction(direction: "undo" | "redo", available?: boolean) {
    if (!available || locked || restoring) return;
    return async () => {
      setRestoring(true);
      try {
        setNotice("");
        await run(async () => {
          await window.stickerSmith.packs[direction]({ packId, revision });
          setNotice(
            direction === "undo"
              ? "Undid " + (undoLabel ?? "last edit")
              : "Redid " + (redoLabel ?? "last edit"),
          );
        });
      } finally {
        setRestoring(false);
      }
    };
  }
  const undo = historyAction("undo", canUndo);
  const redo = historyAction("redo", canRedo);
  const selectAll = () => {
    selection.setSelectedStickerIds(visibleStickerIds);
    selection.setSelectionAnchorId(visibleStickerIds[0] ?? null);
  };
  useCommands(
    "Stickers",
    locked
      ? []
      : [
          {
            label: "Clear selection",
            shortcut: "escape",
            run: ids.length ? clear : undefined,
          },
          {
            label: "Move selection to position…",
            run: canPosition ? () => setMovingTo(true) : undefined,
          },
          {
            label: "Delete selected stickers…",
            shortcut: "delete",
            run: ids.length ? () => setDeleteStickerIds(ids) : undefined,
          },
          {
            label: "Undo " + (undoLabel ?? "last edit"),
            shortcut: "z",
            run: undo,
          },
          {
            label: "Redo " + (redoLabel ?? "last edit"),
            shortcut: "shift+z",
            run: redo,
          },
          {
            label: "Find sticker by file or emoji",
            shortcut: "f",
            run: () =>
              requestAnimationFrame(() => {
                search.current?.focus();
                search.current?.select();
              }),
          },
          {
            label: single ? "Edit emoji" : "Replace emoji for selection",
            shortcut: "e",
            run: ids.length ? editEmoji : undefined,
          },
          {
            label: "Select all visible stickers",
            shortcut: "a",
            run: visibleStickerIds.length ? selectAll : undefined,
          },
        ],
  );
  return (
    <>
      <Snackbar
        open={!!notice}
        autoHideDuration={1800}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        sx={{
          mb: 3,
          "& .MuiSnackbarContent-root": {
            background: "#303236",
            color: "var(--ink)",
            border: "1px solid #53565b",
            minWidth: "auto",
            padding: "0 14px",
          },
        }}
        message={notice}
        onClose={() => setNotice("")}
      />
      <div className="editing">
        <div className="browser">
          {filled?.packId === packId ? (
            <div className="fill-result">
              <AgentFillResult
                result={filled}
                stickers={data.stickerById}
                refreshDetails={refreshDetails}
                onClose={() => setFilled(undefined)}
              />
            </div>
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
              count={visibleStickers.length}
              allSelected={allSelected}
              onAll={allSelected ? clear : selectAll}
              onRedo={redo}
              search={search}
              onSearchResult={focusSearchResult}
              onUndo={undo}
            />
          )}
          {error && (
            <Alert severity="error" onClose={() => setError("")}>
              {error}
            </Alert>
          )}
          <StickerBrowser
            size={size}
            onInspect={() => setInspector(true)}
            onMove={move}
            canMove={canMove}
            anchor={selection.selectionAnchorId}
            onRange={selection.setSelectedStickerIds}
            stickers={visibleStickers}
            iconStickerId={iconStickerId}
            selectedStickerIds={ids}
            selectOnly={selection.selectOnly}
            onStickerClick={selection.handleStickerClick}
            onContextMenu={handleContextMenu}
            setEmojiEditStickerIds={setEmojiEditStickerIds}
          />
          <footer className="grid-foot">
            <span role="status">
              {ids.length
                ? ids.length + " selected"
                : visibleStickers.length + " stickers"}
            </span>
            {ids.length > 0 && (
              <>
                <button
                  className="icon-tool"
                  title="Clear selection"
                  aria-label="Clear selection"
                  onClick={clear}
                >
                  <Close />
                </button>
                <button
                  className="icon-tool"
                  title={
                    (single ? "Edit emoji" : "Replace emoji for all") +
                    "  " +
                    shortcutLabel("e")
                  }
                  aria-label={
                    single ? "Edit selected emoji" : "Replace selected emoji"
                  }
                  onClick={editEmoji}
                >
                  <AddReactionOutlined />
                  <span>Emoji</span>
                </button>
                {canPosition && (
                  <button
                    className="icon-tool"
                    aria-label="Move selection to position"
                    title="Move selection to position"
                    onClick={() => setMovingTo(true)}
                  >
                    <LowPriority />
                    <span>Move…</span>
                  </button>
                )}
                <button
                  className="icon-tool"
                  title="Delete selected stickers  ⌫ / Del"
                  aria-label="Delete selected stickers"
                  onClick={() => setDeleteStickerIds(ids)}
                >
                  <DeleteOutline />
                  <span>Delete</span>
                </button>
              </>
            )}
            {activity}
            {canMove ? (
              !activity && (
                <span className="grid-tip">
                  {linked ? "Linked to Telegram" : "Saved locally"}
                </span>
              )
            ) : (
              <button
                className="grid-tip"
                title="Clear search, filters and sorting to reorder stickers"
                onClick={showPackOrder}
              >
                Show pack order
              </button>
            )}
            <label title="Thumbnail size">
              <GridView />
              <input
                aria-label="Thumbnail size"
                type="range"
                min="82"
                max="218"
                step="4"
                value={size}
                onChange={(event) => setSize(event.currentTarget.valueAsNumber)}
              />
            </label>
          </footer>
        </div>
        {inspector &&
          (single ? (
            <StickerInspector
              sticker={single}
              onEditEmoji={editEmoji}
              onClose={() => setInspector(false)}
              rootPath={rootPath}
              canTrim={!!single.telegram || single.id !== iconStickerId}
              index={visibleStickerIds.indexOf(single.id)}
              count={visibleStickers.length}
              onNavigate={(index) => {
                const id = visibleStickerIds[index];
                if (id) {
                  selection.selectOnly(id);
                  document
                    .querySelectorAll(".still")
                    [index]?.scrollIntoView?.({ block: "nearest" });
                }
              }}
              onTrim={async (trim) => {
                const result =
                  await window.stickerSmith.conversion.convertSelected({
                    packId,
                    stickerIds: [single.id],
                    trim,
                  });
                await refresh();
                const saved = result.find((i) => i.id === single.id);
                if (
                  !saved ||
                  saved.trim?.start !== trim?.start ||
                  saved.trim?.end !== trim?.end
                )
                  throw Error("Trim failed. The previous video was kept.");
              }}
            />
          ) : (
            <aside className="inspector" aria-label="Sticker inspector">
              <header className="inspect-head">
                <strong>
                  {ids.length ? ids.length + " selected" : "Inspector"}
                </strong>
                <button
                  className="icon-tool"
                  aria-label="Close inspector"
                  onClick={() => setInspector(false)}
                >
                  <Close />
                </button>
              </header>
              {ids.length ? (
                <section className="batch">
                  <div className="samples">
                    {selectedStickers
                      .slice(0, ids.length > 9 ? 8 : 9)
                      .map((item) => (
                        <FilePreview
                          key={item.id}
                          embedded
                          absolutePath={item.absolutePath}
                          downloadState={item.downloadState}
                          relativePath={item.relativePath}
                        />
                      ))}
                    {ids.length > 9 && (
                      <span className="sample-count">+{ids.length - 8}</span>
                    )}
                  </div>
                  <p>
                    Replace the emoji on all {ids.length} selected stickers. You
                    can undo this change.
                  </p>
                  <Button
                    variant="contained"
                    startIcon={<AddReactionOutlined />}
                    onClick={editEmoji}
                  >
                    Replace emoji on {ids.length} stickers
                  </Button>
                  {canPosition && (
                    <>
                      <Button
                        startIcon={<LowPriority />}
                        variant="outlined"
                        onClick={() => setMovingTo(true)}
                      >
                        Move {ids.length} stickers…
                      </Button>
                      <p>
                        Drag any selected sticker to move the group together.
                      </p>
                    </>
                  )}
                  <Button color="inherit" onClick={clear}>
                    Deselect all
                  </Button>
                </section>
              ) : (
                <p className="inspector-hint">
                  Select a sticker to preview its loop or edit emoji.
                  Shift-click to select a range.
                </p>
              )}
            </aside>
          ))}
      </div>
      {movingTo && canPosition && (
        <MoveDialog
          count={ids.length}
          total={visibleStickerIds.length}
          initial={visibleStickerIds.findIndex((id) => ids.includes(id)) + 1}
          onClose={() => setMovingTo(false)}
          onMove={(index) => {
            setMovingTo(false);
            move(ids, index);
          }}
        />
      )}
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
              onEditSelected={() => {
                setReview(undefined);
                setEmojiEditStickerIds(review.selectedIds);
              }}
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
                : "Replace emoji on " + emojiEditStickerIds.length + " stickers"
            }
            count={emojiEditStickerIds.length}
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
