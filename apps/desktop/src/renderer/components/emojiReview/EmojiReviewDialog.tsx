import { useMemo, useState } from "react";
import type { StickerItem } from "@sticker-smith/shared";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { EmojiPickerDialog } from "../EmojiPickerDialog";
import { FilePreview } from "../fileBrowser";
import {
  prefersManualReview,
  preferManualReview,
  readAliases,
  readHistory,
  readLearning,
  rememberChoices,
} from "./preferences";
import { AgentSharing } from "./AgentSharing";
import { canSharePreview } from "./agentRequest";
import { ReviewPreferences } from "./ReviewPreferences";
import { studyRanker } from "./study";
import { createRanker, mergeSuggestions, packFavorites } from "./suggestions";
import { useAgentSuggestions, usePersonalization } from "./usePersonalization";

const modes = ["Local", "Agent-assisted", "Manual"] as const;
type Decision = {
  stickerId: string;
  emojis: string[];
  bulk?: boolean;
  manual?: boolean;
};
type Step = { focus: string | undefined; decisions: Decision[] };
const empty: string[] = [];

export default function EmojiReviewDialog({
  packId,
  stickers,
  revision,
  allStickers = stickers,
  selectedIds = empty,
  startWithAgent = false,
  onClose,
  refreshDetails,
}: {
  packId: string;
  stickers: StickerItem[];
  revision?: string;
  allStickers?: StickerItem[];
  selectedIds?: string[];
  startWithAgent?: boolean;
  onClose: () => void;
  refreshDetails: () => Promise<unknown>;
}) {
  const [mode, setMode] = useState<(typeof modes)[number]>(() =>
    startWithAgent
      ? "Agent-assisted"
      : prefersManualReview()
        ? "Manual"
        : "Local",
  );
  const manual = mode === "Manual";
  const assisted = mode === "Agent-assisted";
  const [learning, setLearning] = useState(() => readLearning(packId));
  const { examples, predictions, learned, status } = usePersonalization(
    packId,
    learning,
    allStickers,
    stickers,
    manual,
  );
  const { connection, agent } = useAgentSuggestions(packId, revision);
  const existingGrant = connection?.grants.find((g) => g.packId === packId);
  const [history, setHistory] = useState(readHistory);
  const [aliases, setAliases] = useState(() => readAliases(packId));
  const [steps, setSteps] = useState<Step[]>([]);
  const [focus, setFocus] = useState<string>();
  const [picking, setPicking] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const items = useMemo(() => {
    const untagged = stickers.filter((item) => !item.emojiList.length);
    if (manual)
      return untagged.map((sticker) => ({ sticker, suggestions: [] }));
    const baseline = createRanker(aliases, history);
    const rank = import.meta.env.DEV
      ? studyRanker(baseline, import.meta.env.VITE_EMOJI_STUDY)
      : baseline;
    const frequent = packFavorites(examples);
    return untagged.map((sticker) => ({
      sticker,
      suggestions:
        import.meta.env.DEV && import.meta.env.VITE_EMOJI_STUDY
          ? rank(sticker.originalFileName, sticker.relativePath)
          : mergeSuggestions(
              baseline(sticker.originalFileName),
              assisted ? agent.get(sticker.id) : undefined,
              predictions.get(sticker.id),
              !!learned,
              frequent,
            ),
    }));
  }, [
    stickers,
    aliases,
    history,
    examples,
    agent,
    predictions,
    learned,
    manual,
    assisted,
  ]);

  const decisions = new Map(
    steps.flatMap((step) =>
      step.decisions.map((choice) => [choice.stickerId, choice] as const),
    ),
  );
  const pending = items.filter(({ sticker }) => !decisions.has(sticker.id));
  const current =
    items.find(({ sticker }) => sticker.id === focus) ?? pending[0];
  const sticker = current?.sticker;
  const selected = sticker && decisions.get(sticker.id);
  const selectedSet = new Set(selectedIds);
  const targets = pending
    .map((item) => item.sticker)
    .filter(
      (item) =>
        canSharePreview(item) &&
        (selectedIds.length
          ? selectedSet.has(item.id)
          : item.id === sticker?.id),
    );
  const fill = pending.flatMap(({ sticker, suggestions }) =>
    suggestions.length && !(assisted && agent.has(sticker.id))
      ? [{ stickerId: sticker.id, emojis: [suggestions[0].emoji], bulk: true }]
      : [],
  );
  const approved = items.flatMap(({ sticker }) => {
    const choice = decisions.get(sticker.id);
    return choice?.emojis.length ? [choice] : [];
  });

  function stage(choices: Decision[]) {
    setSteps([...steps, { focus: sticker?.id, decisions: choices }]);
    setFocus(undefined);
    setPicking(undefined);
  }
  function choose(emojis: string[]) {
    if (sticker) stage([{ stickerId: sticker.id, emojis, manual }]);
  }
  function undo() {
    setFocus(steps.at(-1)?.focus);
    setSteps(steps.slice(0, -1));
  }
  async function save() {
    setSaving(true);
    setError("");
    try {
      const details = await window.stickerSmith.stickers.fillEmptyEmojis({
        packId,
        assignments: approved.map(({ stickerId, emojis }) => ({
          stickerId,
          emojis,
        })),
      });
      const learnable = approved.filter(
        (choice) => !choice.bulk && !choice.manual,
      );
      if (!manual && learnable.length) {
        rememberChoices(
          details.stickers,
          learnable.map((choice) => choice.stickerId),
        );
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save tags.");
      setSaving(false);
      await refreshDetails().catch(() => undefined);
      return;
    }
    try {
      await refreshDetails();
      onClose();
    } catch {
      setSaved(true);
      setSaving(false);
      setError("Tags saved. Reopen the pack to refresh it.");
    }
  }

  if (saved) {
    return (
      <Dialog open onClose={onClose}>
        <DialogContent>
          <Alert severity="warning">{error}</Alert>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Close</Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      maxWidth="sm"
      fullWidth
      onClose={saving || steps.length ? undefined : onClose}
    >
      <DialogTitle>Review emoji</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <ToggleButtonGroup
            size="small"
            fullWidth
            exclusive
            aria-label="Suggestion mode"
            value={mode}
            disabled={saving}
          >
            {modes.map((option) => (
              <ToggleButton
                key={option}
                value={option}
                onClick={() => {
                  if (option !== "Agent-assisted")
                    preferManualReview(option === "Manual");
                  setMode(option);
                }}
              >
                {option}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          {assisted ? (
            connection && revision ? (
              <AgentSharing
                key={connection.connectionId}
                {...{ connection, packId, revision, targets }}
                disabled={saving}
              />
            ) : (
              <Typography variant="body2">
                Use Connect agent in the sidebar to connect a client that can
                view images. No previews are shared.
              </Typography>
            )
          ) : (
            <Typography variant="caption" color="text.secondary">
              {manual
                ? "Choose emoji yourself. Suggestions and learning are paused."
                : "Suggestions run on this device. No previews are sent by local review."}
              {existingGrant &&
                existingGrant.access !== "selected" &&
                " This pack is also shared separately in Agent access."}
            </Typography>
          )}
          <Typography variant="body2" color="text.secondary" role="status">
            {pending.length} left · {approved.length} to save ·{" "}
            {stickers.length - items.length} already tagged
          </Typography>
          {status && (
            <Typography variant="caption" color="text.secondary">
              {status}
            </Typography>
          )}
          {items.length > 0 && (
            <TextField
              select
              size="small"
              label="Review untagged stickers"
              slotProps={{ select: { native: true } }}
              value={sticker?.id ?? ""}
              disabled={saving}
              onChange={(event) => setFocus(event.target.value)}
            >
              {!sticker && (
                <option value="">Review complete · revisit a choice</option>
              )}
              {items.map(({ sticker: item }) => {
                const choice = decisions.get(item.id);
                const status = choice
                  ? choice.emojis.join(" ") || "Skipped"
                  : "Pending";
                return (
                  <option key={item.id} value={item.id}>
                    {choice?.bulk && "Filled "}
                    {status} · {item.originalFileName ?? item.relativePath}
                  </option>
                );
              })}
            </TextField>
          )}
          {sticker && current ? (
            <>
              <Box
                sx={{ height: 180, bgcolor: "action.hover", borderRadius: 1 }}
              >
                <FilePreview
                  absolutePath={sticker.absolutePath}
                  relativePath={sticker.relativePath}
                  downloadState={sticker.downloadState}
                />
              </Box>
              <Typography variant="body2">
                {manual
                  ? "Choose emoji or skip this sticker."
                  : current.suggestions.length
                    ? "Select a suggestion to accept and advance."
                    : "No match. Choose emoji or skip this sticker."}
              </Typography>
              <Stack direction="row" spacing={1}>
                {current.suggestions.map(({ emoji, reason }) => (
                  <Button
                    key={emoji}
                    variant="outlined"
                    fullWidth
                    disabled={saving}
                    onClick={() => choose([emoji])}
                  >
                    <Stack component="span">
                      <Typography component="span" fontSize={26}>
                        {emoji}
                      </Typography>
                      <Typography variant="caption">{reason}</Typography>
                    </Stack>
                  </Button>
                ))}
              </Stack>
              <Stack direction="row" spacing={1}>
                <Button
                  onClick={() => setPicking(sticker.id)}
                  disabled={saving}
                >
                  Choose emoji
                </Button>
                <Button onClick={() => choose([])} disabled={saving}>
                  Skip
                </Button>
                {!manual && (
                  <Button
                    disabled={!fill.length || saving}
                    onClick={() => stage(fill)}
                  >
                    Fill empty only ({fill.length})
                  </Button>
                )}
              </Stack>
              {picking === sticker.id && (
                <EmojiPickerDialog
                  open
                  title="Choose emoji"
                  initialEmojis={selected?.emojis ?? empty}
                  onConfirm={choose}
                  onClose={() => setPicking(undefined)}
                />
              )}
            </>
          ) : (
            <Typography variant="body2">
              {items.length
                ? "Check your choices above before saving."
                : "No untagged stickers in this view."}
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary">
            {!manual &&
              "Fill stages the first local match for pending stickers. "}
            {assisted && "Agent suggestions need individual review. "}
            Skipped stickers stay empty. You can undo until you save.
          </Typography>
          {!saving && !manual && (
            <ReviewPreferences
              {...{
                packId,
                history,
                aliases,
                learning,
                setLearning,
                setHistory,
                setAliases,
              }}
            />
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={saving || !steps.length} onClick={undo}>
          Undo
        </Button>
        <Button disabled={saving} onClick={onClose}>
          {approved.length ? "Discard" : "Close"}
        </Button>
        <Button
          disabled={saving || !approved.length}
          variant="contained"
          onClick={save}
        >
          Save ({approved.length})
        </Button>
      </DialogActions>
    </Dialog>
  );
}
