import { useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import LinearProgress from "@mui/material/LinearProgress";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import {
  directAgents,
  agentModelSchema,
  directAgentSchema,
  type AutoFillInput,
  type AutoFillResult,
  type FillEmptyEmojisInput,
  type StickerItem,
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

const modes = ["local", ...directAgentSchema.options, "mcp"] as const;
const options = {
  local: { label: "Local", initialModel: "" },
  ...directAgents,
  mcp: { label: "MCP", initialModel: "" },
};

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
  const [mode, setMode] = useState<(typeof modes)[number]>("local");
  const [model, setModel] = useState("");
  const [limit, setLimit] = useState<AutoFillInput["limit"]>(1);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [completed, setCompleted] = useState(0);
  const [error, setError] = useState("");
  const active = useRef<string | undefined>(undefined);
  const api = window.stickerSmith.stickers;
  const count = targets.length;
  const remote = mode !== "local" && mode !== "mcp";
  const { label } = options[mode];
  const modelId = model.trim();
  const invalidModel =
    !!modelId && !agentModelSchema.safeParse(modelId).success;
  useEffect(() => {
    if (mode === "mcp" && !connection) setMode("local");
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
    if (active.current || mode === "mcp" || invalidModel) return;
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
          ? {
              ...selection,
              source: mode,
              model: modelId || undefined,
              sharePreviews: true,
            }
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

  if (mode === "mcp" && connection) {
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
            {modes.map((option) => (
              <ToggleButton
                key={option}
                value={option}
                disabled={running || (option === "mcp" && !connection)}
                title={
                  option === "mcp" && !connection
                    ? "Choose Connect agent in the app menu to use MCP"
                    : undefined
                }
                onClick={() => {
                  if (option === mode) return;
                  setMode(option);
                  setModel(options[option].initialModel);
                  setError("");
                }}
              >
                {options[option].label}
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
                    ? `${label} · ${completed} of ${count} processed`
                    : "Finding emoji on this device…"}
              </Typography>
            </>
          ) : (
            <>
              <Typography variant="body2">
                {remote
                  ? `Send up to three preview frames per sticker to ${directAgents[mode].recipient} through ${label}. This uses your signed-in account’s allowance.`
                  : "Use on-device vision when installed, plus filenames and saved preferences. Local mode sends no images."}
              </Typography>
              {remote && (
                <details>
                  <Typography
                    component="summary"
                    variant="body2"
                    sx={{ cursor: "pointer", overflowWrap: "anywhere" }}
                  >
                    Model · {modelId || `${label} default`}
                  </Typography>
                  <TextField
                    fullWidth
                    size="small"
                    sx={{ mt: 1 }}
                    label={`${label} model`}
                    value={model}
                    error={invalidModel}
                    onChange={(event) => {
                      setModel(event.target.value);
                      setError("");
                    }}
                    helperText={
                      invalidModel
                        ? "Enter a model ID without spaces or flags."
                        : "Use a vision model or leave blank for the CLI default."
                    }
                  />
                </details>
              )}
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
            disabled={!count || mode === "mcp" || invalidModel}
            onClick={start}
          >
            {remote ? `Send to ${label} & fill` : "Auto-fill locally"}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
