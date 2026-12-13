import Close from "@mui/icons-material/Close";
import ChevronLeft from "@mui/icons-material/ChevronLeft";
import ChevronRight from "@mui/icons-material/ChevronRight";
import Add from "@mui/icons-material/Add";
import type { StickerItem, Trim } from "@sticker-smith/shared";
import { formatBytes } from "../fileBrowser";
import { outputLimit } from "./stickerStatus";
import { ReviewValue } from "../ReviewValue";
import { LoopEditor } from "./LoopEditor";

export function StickerInspector({
  sticker,
  onEditEmoji,
  onClose,
  rootPath,
  onTrim,
  onNavigate,
  canTrim,
  index,
  count,
}: {
  sticker: StickerItem;
  onEditEmoji: () => void;
  onClose: () => void;
  rootPath: string;
  onTrim: (trim: Trim | null) => Promise<void>;
  onNavigate: (index: number) => void;
  canTrim: boolean;
  index: number;
  count: number;
}) {
  const name = sticker.originalFileName ?? sticker.relativePath;
  const limit = outputLimit(!canTrim);
  return (
    <aside className="inspector" aria-label="Sticker inspector">
      <header className="inspect-head">
        <strong title={name}>{name}</strong>
        <button
          className="icon-tool"
          aria-label="Previous sticker"
          disabled={index <= 0}
          onClick={() => onNavigate(index - 1)}
        >
          <ChevronLeft />
        </button>
        <span aria-live="polite">
          {index + 1} / {count}
        </span>
        <button
          className="icon-tool"
          aria-label="Next sticker"
          disabled={index >= count - 1}
          onClick={() => onNavigate(index + 1)}
        >
          <ChevronRight />
        </button>
        <button
          className="icon-tool"
          aria-label="Close inspector"
          onClick={onClose}
        >
          <Close />
        </button>
      </header>
      {!sticker.downloadState || sticker.downloadState === "ready" ? (
        <LoopEditor
          key={sticker.id + sticker.updatedAt}
          sticker={sticker}
          canTrim={canTrim}
          rootPath={rootPath}
          onTrim={onTrim}
        />
      ) : (
        <p className="inspector-hint">
          Download or repair this sticker to preview it.
        </p>
      )}
      {canTrim && (
        <section className="adjust">
          <h2>Emoji</h2>
          <button
            className="emoji-line"
            aria-label="Edit emoji"
            aria-describedby="inspector-emoji"
            onClick={onEditEmoji}
          >
            {sticker.emojiList.length ? (
              <span id="inspector-emoji">
                <ReviewValue value={sticker.emojiList.join(" ")} />
              </span>
            ) : (
              <small id="inspector-emoji">Add emoji for Telegram</small>
            )}
            <Add />
          </button>
        </section>
      )}
      <section className="adjust">
        <div className="heading-row">
          <h2>WebM {canTrim ? "sticker" : "cover"}</h2>
          <span className={sticker.sizeBytes > limit ? "attention" : ""}>
            {formatBytes(sticker.sizeBytes)} / {formatBytes(limit)}
          </span>
        </div>
        <progress
          aria-label="WebM file size"
          max={limit}
          value={sticker.sizeBytes}
          data-exceeded={sticker.sizeBytes > limit}
        />
      </section>
    </aside>
  );
}
