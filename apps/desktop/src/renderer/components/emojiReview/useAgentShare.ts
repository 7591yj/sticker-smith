import { useEffect, useRef, useState } from "react";
import type { ReviewConnection, StickerItem } from "@sticker-smith/shared";
import { emojiRequest } from "./agentRequest";

export type ShareProps = {
  connection: ReviewConnection;
  packId: string;
  revision: string;
  targets: StickerItem[];
};

export function useAgentShare(props: ShareProps, fillLimit?: 1 | 2 | 3) {
  const { connection, packId, revision, targets } = props;
  const api = window.stickerSmith.review!;
  const { connectionId } = connection;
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
          ...(fillLimit ? { fillLimit } : {}),
        });
        if (!ownsShare.current) return;
      }
      try {
        await navigator.clipboard.writeText(
          emojiRequest(packId, stickerIds, fillLimit),
        );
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

  return { grant, busy, error, copied, request, stop, ownsShare };
}
