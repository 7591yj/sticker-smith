import { useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import LinearProgress from "@mui/material/LinearProgress";
import Stack from "@mui/material/Stack";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import type {
  AutoFillInput,
  AutoFillResult,
  FillEmptyEmojisInput,
  StickerItem,
} from "@sticker-smith/shared";
import { AgentFillDialog } from "./AgentFillDialog";
import { FillLimit, FillPreviews } from "./FillOptions";
import {
  currentExamples,
  readAliases,
  readHistory,
  readLearning,
} from "./preferences";
import { useAgentConnection } from "./usePersonalization";

export default function AutoFillDialog({
  packId,
  revision,
  targets,
  allStickers,
  onClose,
  onFilled,
}: {
  packId: string;
  revision: string;
  targets: StickerItem[];
  allStickers: StickerItem[];
  onClose: () => void;
  onFilled: (result: FillEmptyEmojisInput | AutoFillResult) => void;
}) {
  const connection = useAgentConnection(revision);
  const [mode, setMode] = useState<"Local" | "Astra" | "MCP">("Local");
  const [limit, setLimit] = useState<AutoFillInput["limit"]>(1);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [completed, setCompleted] = useState(0);
  const [error, setError] = useState("");
  const active = useRef<string | undefined>(undefined);
  const api = window.stickerSmith.stickers;
  const count = targets.length;
  const remote = mode === "Astra";
  useEffect(() => {
    if (mode === "MCP" && !connection) setMode("Local");
  }, [mode, connection]);

  useEffect(
    () => () => {
      const job = active.current;
      active.current = undefined;
      if (job) void api.cancelAutoFill(job).catch(() => undefined);
    },
    [api],
  );

  function close() {
    const job = active.current;
    if (!job) return onClose();
    setCancelling(true);
    void api.cancelAutoFill(job).catch(() => setCancelling(false));
  }

  async function start() {
    if (active.current || mode === "MCP") return;
    const jobId = crypto.randomUUID();
    active.current = jobId;
    setRunning(true);
    setError("");
    setCompleted(0);
    const unsubscribe = api.onAutoFillProgress((id, n) => {
      if (active.current === id) setCompleted(n);
    });
    const selection = {
      packId,
      revision,
      jobId,
      limit,
      stickerIds: targets.map((s) => s.id),
    };
    try {
      const result = await api.autoFill(
        remote
          ? { ...selection, source: "astra", sharePreviews: true }
          : {
              ...selection,
              source: "local",
              examples: currentExamples(readLearning(packId), allStickers),
              aliases: readAliases(packId),
              history: readHistory(),
            },
      );
      if (active.current !== jobId) return;
      if (result) onFilled(result);
      else onClose();
    } catch (cause) {
      if (active.current === jobId)
        setError(
          cause instanceof Error
            ? cause.message.replace(
                /^Error invoking remote method .*?: Error: /,
                "",
              )
            : "Could not fill emoji. Try again.",
        );
    } finally {
      unsubscribe();
      if (active.current === jobId) {
        active.current = undefined;
        setRunning(false);
        setCancelling(false);
      }
    }
  }

  if (mode === "MCP" && connection) {
    return (
      <AgentFillDialog
        key={connection.connectionId}
        {...{ packId, revision, targets, connection, onClose, onFilled }}
      />
    );
  }
  return (
    <Dialog
      open
      fullWidth
      maxWidth="xs"
      onClose={cancelling ? undefined : close}
    >
      <DialogTitle>Auto-fill emoji</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <ToggleButtonGroup
            fullWidth
            exclusive
            size="small"
            value={mode}
            disabled={running}
            aria-label="Emoji source"
          >
            {(["Local", "Astra", "MCP"] as const).map((option) => (
              <ToggleButton
                key={option}
                value={option}
                disabled={running || (option === "MCP" && !connection)}
                title={
                  option === "MCP" && !connection
                    ? "Connect an agent in the sidebar to use MCP"
                    : undefined
                }
                onClick={() => {
                  setMode(option);
                  setError("");
                }}
              >
                {option}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Typography variant="body2">
            {count} untagged {count === 1 ? "sticker" : "stickers"}
          </Typography>
          <FillPreviews targets={targets} />
          {running ? (
            <>
              <LinearProgress
                variant={completed ? "determinate" : "indeterminate"}
                value={(100 * completed) / count}
              />
              <Typography role="status" variant="body2">
                {cancelling
                  ? "Stopping…"
                  : remote
                    ? `Astra · ${completed} of ${count} processed`
                    : "Finding emoji on this device…"}
              </Typography>
            </>
          ) : (
            <>
              <Typography variant="body2">
                {remote
                  ? "Send up to three preview frames per sticker to GPT-6.3 Astra through your signed-in Codex CLI. This uses your Codex allowance."
                  : "Use on-device vision when installed, plus filenames and saved preferences. Local mode sends no images."}
              </Typography>
              <FillLimit {...{ limit, setLimit }} disabled={running} />
              <Typography variant="caption" color="text.secondary">
                {limit === 1
                  ? "Save the first match automatically."
                  : `Save up to ${limit} matches per sticker.`}{" "}
                Edit in the gallery or undo the batch.
                {remote && " Cancelling cannot recall previews already sent."}
              </Typography>
              {error && <Alert severity="error">{error}</Alert>}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={cancelling} onClick={close}>
          Cancel
        </Button>
        {!running && (
          <Button
            variant="contained"
            disabled={!count || mode === "MCP"}
            onClick={start}
          >
            {remote ? "Send to Astra & fill" : "Auto-fill locally"}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
