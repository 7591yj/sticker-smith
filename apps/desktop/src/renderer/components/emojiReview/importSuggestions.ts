import {
  directAgents,
  type EmojiPredictions,
  type StickerPackDetails,
} from "@sticker-smith/shared";
import {
  createRanker,
  mergeSuggestions,
  packFavorites,
} from "../../../emojiSuggestions";
import { canSharePreview } from "./agentRequest";
import {
  currentExamples,
  readLearning,
  readAliases,
  readHistory,
} from "./preferences";
import { readImportPreference } from "./importPreferences";

export function importBatch(details: StickerPackDetails, ids?: string[]) {
  const preference = readImportPreference();
  if (preference.source === "off") return;
  const included = ids && new Set(ids);
  const stickers = details.stickers.filter(
    (s) => (!included || included.has(s.id)) && canSharePreview(s),
  );
  if (!stickers.length) return;
  const subset = !!included && included.size < details.stickers.length;
  return { preference, stickers, details, subset };
}

export type ImportBatch = NonNullable<ReturnType<typeof importBatch>>;

export async function suggestAfterImport(
  { preference, stickers, details }: ImportBatch,
  signal: AbortSignal,
  progress?: (completed: number) => void,
) {
  const { id: packId, updatedAt: revision } = details.pack;
  const targetIds = stickers.map((s) => s.id);
  signal.throwIfAborted();
  const api = window.stickerSmith;
  const examples = currentExamples(readLearning(packId), details.stickers);
  let predictions: EmojiPredictions["predictions"] = [];
  let useText = false;
  let notice = "";
  if (preference.source === "codex" || preference.source === "claude") {
    const jobId = crypto.randomUUID();
    const provider = directAgents[preference.source];
    const unsubscribe =
      progress &&
      api.stickers.onAutoFillProgress((id, n) => {
        if (id === jobId && !signal.aborted) progress(n);
      });
    const cancel = () =>
      void api.stickers.cancelAutoFill(jobId).catch(() => undefined);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const result = await api.stickers.suggestEmoji({
        ...preference,
        packId,
        revision,
        jobId,
        stickerIds: targetIds,
        limit: 1,
        model: provider.initialModel || undefined,
      });
      predictions = result?.assignments ?? [];
    } catch {
      notice = provider.label + " couldn’t finish tagging. Try Review emoji.";
    } finally {
      unsubscribe?.();
      signal.removeEventListener("abort", cancel);
    }
  } else if (preference.source === "mcp") {
    const review = api.review;
    const connection = await review?.state().catch(() => null);
    signal.throwIfAborted();
    if (
      review &&
      connection?.sampling &&
      connection.connectionId === preference.connectionId
    ) {
      const cancel = () =>
        void review.sampleImport(null).catch(() => undefined);
      signal.addEventListener("abort", cancel, { once: true });
      try {
        predictions = await review.sampleImport({
          packId,
          revision,
          connectionId: connection.connectionId,
          stickerIds: targetIds,
        });
      } catch {
        notice = "The MCP client couldn’t add emoji.";
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    } else {
      notice = "MCP disconnected. Choose a client in Emoji settings.";
    }
  } else {
    const cancel = () =>
      void api.stickers.personalize(null, "import").catch(() => undefined);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const result = await api.stickers.personalize(
        {
          packId,
          targetIds,
          examples,
        },
        "import",
      );
      if (result) {
        predictions = result.predictions;
      } else {
        useText = true;
        notice = "No local model installed. Used local text matches.";
      }
    } catch {
      useText = true;
      notice = "Local model unavailable. Used local text matches.";
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  signal.throwIfAborted();
  const byId = new Map(predictions.map((p) => [p.stickerId, p.emojis[0]]));
  const rank = useText
    ? createRanker(readAliases(packId), readHistory())
    : undefined;
  const frequent = packFavorites(examples);
  const assignments = stickers.flatMap((item) => {
    const emoji = rank
      ? mergeSuggestions(
          rank(item.originalFileName),
          undefined,
          undefined,
          false,
          frequent,
        )[0]?.emoji
      : byId.get(item.id);
    return emoji && item.sha256
      ? [{ stickerId: item.id, emojis: [emoji], expectedSha256: item.sha256 }]
      : [];
  });
  return { assignments, notice };
}
