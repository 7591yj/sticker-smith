import {
  useState,
  useCallback,
  useMemo,
  type Dispatch,
  type DragEvent,
  type MouseEvent,
  type SetStateAction,
} from "react";
import type { StickerItem } from "@sticker-smith/shared";
import { emojiName } from "../ReviewValue";
import { FilePreview } from "../fileBrowser";
import { getStickerStatus, isOversized } from "./stickerStatus";

// Hit-test the gutters too, so the bar stays in place when the pointer is on it.
function dropEdge(event: DragEvent<HTMLDivElement>) {
  const grid = event.currentTarget;
  const first = grid.firstElementChild;
  if (!first) return;
  const rect = first.getBoundingClientRect();
  const style = getComputedStyle(grid);
  const columns = style.gridTemplateColumns.split(" ").length;
  const gap = parseFloat(style.columnGap) || 0;
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  const column = Math.min(
    columns - 1,
    Math.max(0, Math.floor((x + gap / 2) / (rect.width + gap))),
  );
  const row = Math.max(0, Math.floor((y + gap / 2) / (rect.height + gap)));
  const index = Math.min(row * columns + column, grid.childElementCount - 1);
  const target = grid.children[index]!.getBoundingClientRect();
  const after = event.clientX >= target.left + target.width / 2;
  return { index, after };
}

export function StickerBrowser({
  stickers,
  iconStickerId,
  selectedStickerIds,
  selectOnly,
  onStickerClick,
  onContextMenu,
  setEmojiEditStickerIds,
  onMove,
  canMove,
  anchor,
  onRange,
  size,
  onInspect,
}: {
  size: number;
  onInspect: () => void;
  stickers: StickerItem[];
  iconStickerId: string | null;
  selectedStickerIds: string[];
  selectOnly: (stickerId: string) => void;
  onStickerClick: (
    event: MouseEvent<HTMLElement>,
    sticker: StickerItem,
  ) => void;
  onContextMenu: (event: MouseEvent, sticker: StickerItem) => void;
  onMove: (ids: string[], index: number) => void;
  canMove: boolean;
  anchor: string | null;
  onRange: (ids: string[]) => void;
  setEmojiEditStickerIds: Dispatch<SetStateAction<string[] | null>>;
}) {
  const [drag, setDrag] = useState<string[]>([]);
  const [edge, setEdge] = useState<ReturnType<typeof dropEdge>>();
  const [focusedId, setFocusedId] = useState<string>();
  function resetDrag() {
    setDrag([]);
    setEdge(undefined);
  }

  const selectedSet = useMemo(
    () => new Set(selectedStickerIds),
    [selectedStickerIds],
  );
  const tabStop =
    focusedId && selectedSet.has(focusedId)
      ? focusedId
      : (selectedStickerIds[0] ?? stickers[0]?.id);
  const handleEditEmoji = useCallback(
    (stickerId: string) => {
      selectOnly(stickerId);
      setEmojiEditStickerIds([stickerId]);
    },
    [selectOnly, setEmojiEditStickerIds],
  );

  return (
    <div className="sheet">
      {!stickers.length && (
        <p>No stickers to show. Clear the filters or add files.</p>
      )}
      <div
        className="contact-sheet"
        onDragOver={(event) => {
          if (!drag.length || !canMove) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          const next = dropEdge(event);
          if (next?.index !== edge?.index || next?.after !== edge?.after)
            setEdge(next);
        }}
        onDragLeave={(event) => {
          if (
            !(
              event.relatedTarget instanceof Node &&
              event.currentTarget.contains(event.relatedTarget)
            )
          )
            setEdge(undefined);
        }}
        onDragEnd={resetDrag}
        onDrop={(event) => {
          if (!drag.length) return;
          event.preventDefault();
          const target = dropEdge(event);
          if (target && canMove) {
            const slot = target.index + Number(target.after);
            const moving = new Set(drag);
            const position = stickers
              .slice(0, slot)
              .filter((item) => !moving.has(item.id)).length;
            onMove(drag, position);
          }
          resetDrag();
        }}
        style={{
          gridTemplateColumns:
            "repeat(auto-fill, minmax(min(100%, " + size + "px), 1fr))",
        }}
      >
        {stickers.map((sticker, index) => {
          const selected = selectedSet.has(sticker.id);
          const status = getStickerStatus(sticker);
          const cover = sticker.id === iconStickerId && !sticker.telegram;
          const oversized = isOversized(sticker, iconStickerId);
          const emojiDescription = sticker.emojiList
            .map((glyph) => emojiName(glyph) ?? glyph)
            .join(" · ");
          const filename = sticker.originalFileName ?? sticker.relativePath;
          const inspect = () => {
            selectOnly(sticker.id);
            onInspect();
          };
          return (
            <div
              className="cell"
              data-dragging={drag.includes(sticker.id)}
              data-selected={selected}
              key={sticker.id}
              data-insert={
                edge?.index === index
                  ? edge.after
                    ? "after"
                    : "before"
                  : undefined
              }
            >
              <button
                className="still"
                tabIndex={sticker.id === tabStop ? 0 : -1}
                onFocus={() => setFocusedId(sticker.id)}
                aria-pressed={selected}
                onClick={(e) => onStickerClick(e, sticker)}
                onDoubleClick={inspect}
                onContextMenu={(e) => onContextMenu(e, sticker)}
                title={sticker.originalFileName ?? sticker.relativePath}
                aria-label={[
                  `Sticker ${index + 1}`,
                  filename,
                  cover && "cover",
                  emojiDescription || (!cover && "needs emoji"),
                ]
                  .filter(Boolean)
                  .join(", ")}
                draggable={canMove}
                onDragStart={(e) => {
                  if (!selected) selectOnly(sticker.id);
                  setDrag(selected ? selectedStickerIds : [sticker.id]);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", sticker.id);
                }}
                onKeyDown={(e) => {
                  if (e.defaultPrevented) return;
                  if (e.key === "Enter") {
                    e.preventDefault();
                    inspect();
                    return;
                  }
                  if (e.key === " ") {
                    e.preventDefault();
                    selectOnly(sticker.id);
                    return;
                  }
                  const grid = e.currentTarget.parentElement?.parentElement;
                  if (!grid) return;
                  const columns = Math.max(
                    1,
                    getComputedStyle(grid).gridTemplateColumns.split(" ")
                      .length,
                  );
                  const delta = new Map([
                    ["ArrowLeft", -1],
                    ["ArrowRight", 1],
                    ["ArrowUp", -columns],
                    ["ArrowDown", columns],
                  ]).get(e.key);
                  if (delta === undefined) return;
                  e.preventDefault();
                  const next = Math.max(
                    0,
                    Math.min(index + delta, stickers.length - 1),
                  );
                  const target = stickers[next]!;
                  if (e.altKey) {
                    if (!canMove || e.repeat) return;
                    const group = selected ? selectedStickerIds : [sticker.id];
                    const first = selected
                      ? stickers.findIndex((item) => selectedSet.has(item.id))
                      : index;
                    onMove(
                      group,
                      Math.max(
                        0,
                        Math.min(first + delta, stickers.length - group.length),
                      ),
                    );
                    return;
                  }
                  const start = stickers.findIndex((s) => s.id === anchor);
                  if (e.shiftKey && start >= 0)
                    onRange(
                      stickers
                        .slice(Math.min(start, next), Math.max(start, next) + 1)
                        .map((s) => s.id),
                    );
                  else selectOnly(target.id);
                  grid.children.item(next)?.querySelector("button")?.focus();
                }}
              >
                <FilePreview
                  embedded
                  absolutePath={sticker.absolutePath}
                  downloadState={sticker.downloadState}
                  relativePath={sticker.relativePath}
                />
                <span className="order">
                  {String(sticker.order + 1).padStart(2, "0")}
                </span>
                {oversized ? (
                  <span className="corner attention">Too large</span>
                ) : (
                  (sticker.id === iconStickerId ||
                    status === "modified" ||
                    sticker.trim) && (
                    <span className="corner">
                      {sticker.id === iconStickerId
                        ? "Cover"
                        : status === "modified"
                          ? "Edited"
                          : "Trimmed"}
                    </span>
                  )
                )}
              </button>
              <div className="caption">
                <button
                  className="file-name"
                  title={filename}
                  onClick={(event) => onStickerClick(event, sticker)}
                  tabIndex={-1}
                >
                  {filename.replace(/\.[^.]+$/, "")}
                </button>
                {!cover && (
                  <button
                    className={
                      sticker.emojiList.length ? "tags" : "tags missing"
                    }
                    tabIndex={-1}
                    aria-label={"Edit emoji for sticker " + (sticker.order + 1)}
                    aria-description={emojiDescription || undefined}
                    title={emojiDescription ? "Edit emoji" : "Add emoji"}
                    onClick={() => handleEditEmoji(sticker.id)}
                  >
                    {sticker.emojiList.join(" ") || "+ Emoji"}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
