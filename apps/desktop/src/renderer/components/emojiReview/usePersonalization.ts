import { useEffect, useMemo, useState } from "react";
import type {
  EmojiPredictions,
  PersonalizeInput,
  ReviewConnection,
  StickerItem,
} from "@sticker-smith/shared";
import { currentExamples, type readLearning } from "./preferences";

export function useAgentConnection(revision: string | boolean | undefined) {
  const [connection, setConnection] = useState<ReviewConnection | null>();
  useEffect(() => {
    const api = window.stickerSmith.review;
    if (!api || !revision) {
      setConnection(null);
      return;
    }
    let sequence = 0;
    const refresh = async () => {
      const request = ++sequence;
      const state = await api.state().catch(() => null);
      if (sequence === request) setConnection(state);
    };
    const unsubscribe = api.subscribe(refresh);
    void refresh();
    return () => {
      sequence++;
      unsubscribe();
    };
  }, [revision]);
  return connection;
}

export function useAgentSuggestions(packId: string, revision?: string) {
  const connection = useAgentConnection(revision);
  const agent = useMemo(() => {
    const grant = connection?.grants.find((g) => g.packId === packId);
    const batch = connection?.emojiSuggestions?.find(
      (b) => b.packId === packId && b.revision === revision,
    );
    return new Map(
      batch?.suggestions
        .filter(
          (item) =>
            grant &&
            (grant.access !== "selected" ||
              (grant.revision === revision &&
                grant.stickerIds.includes(item.stickerId))),
        )
        .map((item) => [item.stickerId, item.emojis]),
    );
  }, [connection, packId, revision]);
  return { connection, agent };
}

export function usePersonalization(
  packId: string,
  learning: ReturnType<typeof readLearning>,
  allStickers: StickerItem[],
  visible: StickerItem[],
  manual: boolean,
) {
  const examples = useMemo(
    () => (manual ? [] : currentExamples(learning, allStickers)),
    [learning, allStickers, manual],
  );
  const input = useMemo(() => {
    if (manual || (import.meta.env.DEV && import.meta.env.VITE_EMOJI_STUDY))
      return;
    const targetIds = visible
      .filter((s) => !s.emojiList.length)
      .map((s) => s.id);
    if (targetIds.length) return { packId, examples, targetIds };
  }, [manual, visible, examples, packId]);
  const [response, setResponse] = useState<{
    input: PersonalizeInput;
    result: EmojiPredictions | null;
    failed?: boolean;
  }>();
  useEffect(() => {
    setResponse(undefined);
    if (!input) return;
    const personalize = window.stickerSmith.stickers.personalize;
    let cancelled = false;
    void personalize(input).then(
      (result) => {
        if (!cancelled) setResponse({ input, result });
      },
      () => {
        if (!cancelled) setResponse({ input, result: null, failed: true });
      },
    );
    return () => {
      cancelled = true;
      void personalize(null).catch(() => undefined);
    };
  }, [input]);
  const active = response?.input === input ? response : undefined;
  const predictions = useMemo(
    () =>
      new Map(
        active?.result?.predictions.map((item) => [
          item.stickerId,
          item.emojis,
        ]),
      ),
    [active],
  );
  const learned = active?.result?.learned;
  function describe() {
    if (!input) return "";
    if (!active)
      return "Checking stickers on this device… You can keep reviewing.";
    if (active.failed)
      return "Local vision unavailable. Using saved choices and filenames.";
    if (!active.result)
      return "Using local text suggestions. No vision model loaded.";
    if (!learned) return "Local vision is using the original model.";
    return `Local vision · ${learned} saved ${learned === 1 ? "example" : "examples"}.`;
  }
  return { predictions, examples, status: describe(), learned };
}
