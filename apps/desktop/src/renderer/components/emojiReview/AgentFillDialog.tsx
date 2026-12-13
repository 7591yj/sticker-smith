import { useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import LinearProgress from "@mui/material/LinearProgress";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import type { FillEmptyEmojisInput } from "@sticker-smith/shared";
import { FillLimit, FillPreviews } from "./FillOptions";
import { type ShareProps, useAgentShare } from "./useAgentShare";

type Props = ShareProps & {
  onClose: () => void;
  onFilled: (result: FillEmptyEmojisInput) => void;
};

export function AgentFillDialog(props: Props) {
  const { connection, packId, revision, targets, onClose, onFilled } = props;
  const [limit, setLimit] = useState<1 | 2 | 3>(1);
  const { grant, busy, error, copied, request, stop, ownsShare } =
    useAgentShare(props, limit);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);
  const active =
    grant?.access === "selected" &&
    grant.revision === revision &&
    grant.fillLimit === limit &&
    ownsShare.current;
  const batch = connection.emojiSuggestions?.find(
    (b) => b.packId === packId && b.revision === revision,
  );
  const count = targets.length;
  const received = batch?.suggestions.length ?? 0;

  useEffect(() => {
    if (!active || !batch?.complete || started.current || failed) return;
    started.current = true;
    setSaving(true);
    void window.stickerSmith
      .review!.applySelection({
        connectionId: connection.connectionId,
        packId,
        revision,
      })
      .then(
        (result) => {
          ownsShare.current = false;
          onFilled(result);
        },
        () => {
          setSaving(false);
          setFailed(true);
        },
      );
  }, [
    active,
    batch?.complete,
    connection.connectionId,
    failed,
    onFilled,
    ownsShare,
    packId,
    revision,
  ]);

  const blocked = !!grant && !active && !saving;
  const disabled = busy || saving;
  return (
    <Dialog open maxWidth="xs" fullWidth onClose={saving ? undefined : onClose}>
      <DialogTitle>
        {active || saving ? "Filling emoji" : "Fill emoji with your agent"}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2">
            <bdi>{connection.client}</bdi> · {count}{" "}
            {count === 1 ? "sticker" : "stickers"}
          </Typography>
          <FillPreviews targets={targets} />
          {blocked ? (
            <Typography variant="body2">
              This pack is already shared. Stop sharing before limiting access
              to this selection. This expires pending release reviews.
            </Typography>
          ) : active || saving ? (
            <>
              {copied && !saving && (
                <Typography variant="body2">
                  Paste the copied request into your agent. Keep this dialog
                  open until it finishes.
                </Typography>
              )}
              <LinearProgress
                variant={received ? "determinate" : "indeterminate"}
                value={(100 * received) / count}
              />
              <Typography variant="body2" role="status">
                {saving
                  ? "Saving emoji…"
                  : `${received} of ${count} received · Saving up to ${limit} per sticker automatically`}
              </Typography>
            </>
          ) : (
            <>
              <Typography variant="body2">
                {limit === 1
                  ? "Automatically save the agent’s first emoji for each sticker."
                  : `Automatically save up to ${limit} ranked emoji per sticker.`}{" "}
                Edit the results in the gallery or undo the batch.
              </Typography>
              <FillLimit {...{ limit, setLimit, disabled }} />
              <Typography variant="caption" color="text.secondary">
                Share the pack name, selected IDs and up to three preview frames
                per sticker. Your agent may send these images to its provider.
                Closing stops access. Sent images cannot be recalled.
              </Typography>
            </>
          )}
          {error && <Alert severity="error">{error}</Alert>}
          {failed && (
            <Alert severity="error">
              Could not save. Check the draft and try again.
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={saving} onClick={onClose}>
          {active ? "Stop sharing" : "Cancel"}
        </Button>
        {blocked ? (
          <Button disabled={disabled} onClick={stop}>
            Stop sharing
          </Button>
        ) : failed && active ? (
          <Button
            onClick={() => {
              started.current = false;
              setFailed(false);
            }}
          >
            Retry save
          </Button>
        ) : (
          <Button
            variant={active ? "outlined" : "contained"}
            disabled={disabled || !count}
            onClick={request}
          >
            {active || saving
              ? "Copy request again"
              : "Share previews & auto-fill"}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
