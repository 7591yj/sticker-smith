import { useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import type { ReviewConnection, StickerItem } from "@sticker-smith/shared";
import { emojiRequest } from "./agentRequest";

export function AgentSharing({
  connection,
  packId,
  revision,
  targets,
  disabled,
}: {
  connection: ReviewConnection;
  packId: string;
  revision: string;
  targets: StickerItem[];
  disabled: boolean;
}) {
  const api = window.stickerSmith.review!;
  const { connectionId, client } = connection;
  const grant = connection.grants.find((g) => g.packId === packId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const ownsShare = useRef(false);

  // Only temporary preview access granted here ends with this review.
  // Other grants are controlled separately from Agent access.
  useEffect(
    () => () => {
      if (ownsShare.current) {
        ownsShare.current = false;
        void api
          .setAccess({ connectionId, packId, access: "none" })
          .catch(() => undefined);
      }
    },
    [api, connectionId, packId, revision],
  );

  async function stop() {
    setBusy(true);
    try {
      await api.setAccess({ connectionId, packId, access: "none" });
      ownsShare.current = false;
      setCopied(false);
      setError("");
    } catch {
      setError("Could not stop sharing. Check Agent access.");
    } finally {
      setBusy(false);
    }
  }

  async function request() {
    const stickerIds =
      grant?.access === "selected"
        ? grant.stickerIds
        : targets.map((s) => s.id);
    setBusy(true);
    setError("");
    try {
      if (!grant) {
        ownsShare.current = true;
        await api.setAccess({
          connectionId,
          packId,
          access: "selected",
          revision,
          stickerIds,
        });
        if (!ownsShare.current) return;
      }
      try {
        await navigator.clipboard.writeText(emojiRequest(packId, stickerIds));
        setCopied(true);
      } catch {
        setError(
          "Could not copy the request. Access is active. Try copying again or stop sharing.",
        );
      }
    } catch {
      ownsShare.current = false;
      setError(
        "Could not share this selection. Check the connection and reopen review.",
      );
    } finally {
      setBusy(false);
    }
  }

  const count =
    grant?.access === "selected" ? grant.stickerIds.length : targets.length;
  return (
    <Stack spacing={0.5}>
      {grant && grant.access !== "selected" ? (
        <Typography variant="body2">
          <bdi>{client}</bdi> already has{" "}
          {grant.access === "draft"
            ? "draft editing"
            : grant.access === "media"
              ? "full media and editing"
              : "preview"}{" "}
          access to this entire pack. Stop sharing first to limit access to a
          selection. This expires pending release reviews.
        </Typography>
      ) : (
        <>
          <Typography variant="body2">
            {grant ? "Sharing with " : "Ask "}
            <bdi>{client}</bdi> · {count} {count === 1 ? "sticker" : "stickers"}
          </Typography>
          {!grant && count > 0 && (
            <Typography variant="caption">
              {targets
                .slice(0, 3)
                .map((s) => s.originalFileName ?? s.relativePath)
                .join(" · ")}
              {count > 3 && ` and ${count - 3} more`}
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary">
            {count
              ? "This shares the pack name, selected IDs and up to three preview frames per sticker. Your agent may send images to its provider. Leaving Agent-assisted ends this share. Sent images cannot be recalled."
              : "Choose an untagged sticker with a converted preview to ask your agent."}
          </Typography>
          {copied && grant && (
            <Typography variant="body2">
              Request copied. Paste it into your agent, then review its
              suggestions here.
            </Typography>
          )}
        </>
      )}
      <Stack direction="row" spacing={1}>
        {(!grant || grant.access === "selected") && count > 0 && (
          <Button
            size="small"
            variant="outlined"
            disabled={busy || disabled}
            onClick={request}
          >
            {grant
              ? "Copy request again"
              : `Share ${count} ${count === 1 ? "preview" : "previews"} and copy request`}
          </Button>
        )}
        {grant && (
          <Button size="small" disabled={busy || disabled} onClick={stop}>
            Stop sharing
          </Button>
        )}
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  );
}
