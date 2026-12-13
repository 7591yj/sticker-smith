import { useCallback, useMemo, useState } from "react";
import type { StickerItem } from "@sticker-smith/shared";
import Alert from "@mui/material/Alert";
import CheckCircleOutline from "@mui/icons-material/CheckCircleOutline";
import TagFaces from "@mui/icons-material/TagFaces";
import Tune from "@mui/icons-material/Tune";
import Tooltip from "@mui/material/Tooltip";
import { EmojiSettings } from "./EmojiSettings";
import type { ImportSuggestions } from "./importSuggestions";
import Undo from "@mui/icons-material/Undo";
import "./review.css";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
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
import {
  createRanker,
  mergeSuggestions,
  packFavorites,
} from "../../../emojiSuggestions";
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
  imported,
  onEditSelected,
  onClose,
  refreshDetails,
}: {
  packId: string;
  stickers: StickerItem[];
  revision?: string;
  allStickers?: StickerItem[];
  selectedIds?: string[];
  imported?: ImportSuggestions;
  onEditSelected?: () => void;
  onClose: () => void;
  refreshDetails: () => Promise<unknown>;
}) {
  const [mode, setMode] = useState<(typeof modes)[number]>(() =>
    !imported && prefersManualReview() ? "Manual" : "Local",
  );
  const manual = mode === "Manual";
  const assisted = mode === "Agent-assisted";
  const [learning, setLearning] = useState(() => readLearning(packId));
  const { examples, predictions, learned, status } = usePersonalization(
    packId,
    learning,
    allStickers,
    stickers,
    manual || !!imported,
  );
  const { connection, agent } = useAgentSuggestions(
    packId,
    imported ? undefined : revision,
  );
  const existingGrant = connection?.grants.find((g) => g.packId === packId);
  const [history, setHistory] = useState(readHistory);
  const [aliases, setAliases] = useState(() => readAliases(packId));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [steps, setSteps] = useState<Step[]>(() => {
    if (!imported) return [];
    const decisions = stickers.flatMap(({ id }) => {
      const pick = imported.suggestions.get(id)?.[0];
      return pick ? [{ stickerId: id, emojis: [pick.emoji], bulk: true }] : [];
    });
    return decisions.length ? [{ focus: stickers[0]?.id, decisions }] : [];
  });
  const [focus, setFocus] = useState<string>();
  const [picking, setPicking] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const items = useMemo(() => {
    const untagged = stickers.filter((item) => !item.emojiList.length);
    if (imported)
      return untagged.map((sticker) => ({
        sticker,
        suggestions: imported.suggestions.get(sticker.id) ?? [],
      }));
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
    imported,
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
    items.find(({ sticker }) => sticker.id === focus) ?? pending[0] ?? items[0];
  const sticker = current?.sticker;
  const scrollToCurrent = useCallback((node: HTMLButtonElement | null) => {
    node?.scrollIntoView?.({ block: "nearest" });
  }, []);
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
    const index = items.findIndex((item) => item === current);
    setFocus(
      !pending.length && choices.length === 1
        ? (items[index + 1]?.sticker.id ?? sticker?.id)
        : undefined,
    );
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

  const complete = !sticker || !current;
  return (
    <Dialog
      open
      maxWidth={false}
      slotProps={{
        paper: {
          className: complete ? "emoji-review complete" : "emoji-review",
        },
      }}
      onClose={saving || approved.length ? undefined : onClose}
    >
      <DialogTitle>
        <TagFaces fontSize="small" />
        Review emoji
        {!complete && (
          <span className="review-count" role="status">
            {pending.length > 0 && pending.length + " left · "}
            {approved.length} to save
          </span>
        )}
        <Tooltip title="Emoji settings" describeChild>
          <button
            className="review-settings"
            aria-label="Emoji settings"
            disabled={saving}
            onClick={() => setSettingsOpen(true)}
          >
            <Tune fontSize="small" />
          </button>
        </Tooltip>
      </DialogTitle>
      {settingsOpen && <EmojiSettings onClose={() => setSettingsOpen(false)} />}
      <DialogContent>
        {complete ? (
          <div className="review-complete" role="status">
            <CheckCircleOutline />
            <div>
              <h2>
                {stickers.length === 0
                  ? "No stickers in this view"
                  : stickers.length === 1
                    ? "This sticker already has emoji"
                    : "All " + stickers.length + " stickers have emoji"}
              </h2>
              {stickers.length !== allStickers.length && (
                <p>Review covers the current view.</p>
              )}
            </div>
          </div>
        ) : (
          <>
            {(!imported || fill.length > 0) && (
              <div className="review-bar">
                {imported ? (
                  <p role="note">Restore automatic picks</p>
                ) : (
                  <div
                    className="review-modes"
                    role="group"
                    aria-label="Suggestion mode"
                  >
                    {modes.map((option) => (
                      <button
                        key={option}
                        disabled={saving}
                        aria-pressed={option === mode}
                        onClick={() => {
                          if (option !== "Agent-assisted")
                            preferManualReview(option === "Manual");
                          setMode(option);
                        }}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                )}
                {!manual && fill.length > 0 && (
                  <Button
                    size="small"
                    disabled={saving}
                    onClick={() => stage(fill)}
                  >
                    Fill empty only ({fill.length})
                  </Button>
                )}
              </div>
            )}
            {assisted && (
              <div className="review-sharing">
                {connection && revision ? (
                  <AgentSharing
                    key={connection.connectionId}
                    {...{ connection, packId, revision, targets }}
                    disabled={saving}
                  />
                ) : (
                  <p>
                    Choose Connect agent in the app menu to use MCP. No previews
                    shared.
                  </p>
                )}
              </div>
            )}
            <div className="review-desk">
              <div
                className="review-list"
                role="listbox"
                aria-label="Review untagged stickers"
                onKeyDown={(event) => {
                  const index = items.indexOf(current);
                  const next = {
                    ArrowDown: index + 1,
                    ArrowUp: index - 1,
                    Home: 0,
                    End: items.length - 1,
                  }[event.key];
                  if (next === undefined || saving) return;
                  event.preventDefault();
                  const target = items[next]?.sticker;
                  if (target) {
                    setFocus(target.id);
                    event.currentTarget
                      .querySelectorAll<HTMLButtonElement>('[role="option"]')
                      [next]?.focus();
                  }
                }}
              >
                {items.map(({ sticker: item }, index) => {
                  const choice = decisions.get(item.id);
                  const active = item.id === sticker.id;
                  const name = item.originalFileName ?? item.relativePath;
                  const label = choice
                    ? choice.emojis.join(" ") || "Skipped"
                    : "Pending";
                  return (
                    <button
                      key={item.id}
                      role="option"
                      aria-selected={active}
                      value={item.id}
                      disabled={saving}
                      tabIndex={active ? 0 : -1}
                      aria-label={name + ", " + label}
                      ref={active ? scrollToCurrent : undefined}
                      onClick={() => setFocus(item.id)}
                    >
                      <small>{String(index + 1).padStart(2, "0")}</small>
                      <div className="review-thumb" aria-hidden="true">
                        <FilePreview {...item} embedded />
                      </div>
                      <span title={name}>{name}</span>
                      {choice?.emojis.length ? (
                        <b title={label}>
                          {choice.emojis[0]}
                          {choice.emojis.length > 1 && (
                            <small>+{choice.emojis.length - 1}</small>
                          )}
                        </b>
                      ) : (
                        <small>{choice ? "Skip" : "—"}</small>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="review-detail">
                <div className="review-preview">
                  <FilePreview {...sticker} />
                </div>
                <div className="review-picks">
                  {current.suggestions.length > 0 ? (
                    current.suggestions.map(({ emoji, reason }) => (
                      <button
                        key={emoji}
                        disabled={saving}
                        title={imported ? reason : undefined}
                        aria-pressed={selected?.emojis.includes(emoji) ?? false}
                        onClick={() => choose([emoji])}
                      >
                        <span>{emoji}</span>
                        {!imported && reason}
                      </button>
                    ))
                  ) : (
                    <p>
                      {manual
                        ? "Suggestions and learning are paused."
                        : "No match yet. Choose emoji or skip."}
                    </p>
                  )}
                </div>
                <div className="review-choices">
                  <Button
                    variant="outlined"
                    onClick={() => setPicking(sticker.id)}
                    disabled={saving}
                  >
                    Choose emoji
                  </Button>
                  <Button onClick={() => choose([])} disabled={saving}>
                    Skip
                  </Button>
                </div>
                {picking === sticker.id && (
                  <EmojiPickerDialog
                    open
                    title="Choose emoji"
                    initialEmojis={selected?.emojis ?? empty}
                    onConfirm={choose}
                    onClose={() => setPicking(undefined)}
                  />
                )}
              </div>
            </div>
            {imported && <p className="review-note">{imported.notice}</p>}
            {!assisted && !manual && status && (
              <p className="review-note">{status}</p>
            )}
            {!assisted &&
              existingGrant &&
              existingGrant.access !== "selected" && (
                <p className="review-note">
                  This pack is shared separately in Agent access.
                </p>
              )}
          </>
        )}
        {!saving && !manual && !imported && (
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
      </DialogContent>
      <DialogActions>
        {complete ? (
          <>
            {!!selectedIds.length && onEditSelected && (
              <Button onClick={onEditSelected}>
                Edit selected ({selectedIds.length})
              </Button>
            )}
            <Button variant="contained" onClick={onClose}>
              Done
            </Button>
          </>
        ) : (
          <>
            {!!steps.length && (
              <Button
                className="review-undo"
                startIcon={<Undo />}
                disabled={saving}
                onClick={undo}
              >
                Undo
              </Button>
            )}
            <Button disabled={saving} onClick={onClose}>
              {approved.length ? "Discard" : "Close"}
            </Button>
            {!!approved.length && (
              <Button disabled={saving} variant="contained" onClick={save}>
                Save ({approved.length})
              </Button>
            )}
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
