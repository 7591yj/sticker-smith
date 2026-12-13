import Close from "@mui/icons-material/Close";
import InfoOutlined from "@mui/icons-material/InfoOutlined";
import CircularProgress from "@mui/material/CircularProgress";
import Tooltip from "@mui/material/Tooltip";
import type { ConversionJobEvent } from "@sticker-smith/shared";
import type { useImportEmoji } from "./emojiReview/useImportEmoji";

export function importStatus(
  latest: ConversionJobEvent | undefined,
  { batch, completed, notice, cancel }: ReturnType<typeof useImportEmoji>,
  selectedPackId: string | null,
) {
  const converting = latest && latest.type !== "job_finished";
  if (!batch && !converting && !notice) return null;

  const count = (latest?.successCount ?? 0) + (latest?.failureCount ?? 0);
  const total = latest?.taskCount ?? 0;
  const conversion = converting
    ? count
      ? "Converting " + count + " / " + total
      : "Converting " + total + (total === 1 ? " file" : " files")
    : "";
  const pack = batch?.details.pack;
  const tagging = pack
    ? "Adding emoji" +
      (selectedPackId === pack.id ? "" : " to " + pack.name) +
      (completed ? " " + completed + " / " + batch.stickers.length : "…")
    : "";
  const label = [tagging, conversion].filter(Boolean).join(" · ") || notice;
  const progress = batch
    ? completed / batch.stickers.length
    : total
      ? count / total
      : 0;
  return (
    <div className="import-status">
      <Tooltip title={label} placement="top" describeChild>
        <span role="status" className="import-label">
          {batch || converting ? (
            <CircularProgress
              size={13}
              thickness={5}
              aria-hidden="true"
              variant={progress ? "determinate" : "indeterminate"}
              value={100 * progress}
            />
          ) : (
            <InfoOutlined />
          )}
          <span>{label}</span>
        </span>
      </Tooltip>
      {batch && cancel && (
        <Tooltip
          title={"Cancel automatic emoji for " + pack?.name}
          describeChild
        >
          <button onClick={cancel} aria-label="Cancel automatic emoji">
            <span>Cancel</span>
            <Close />
          </button>
        </Tooltip>
      )}
    </div>
  );
}
