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
  return { preference, stickers, details };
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
  let source = "";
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
        limit: 3,
        model: provider.initialModel || undefined,
      });
      predictions = result?.assignments ?? [];
      source = provider.label;
      notice = "Suggestions by " + source;
    } catch {
      notice =
        provider.label +
        " unavailable. Check CLI sign-in. Showing local text matches.";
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
        source = "MCP";
        notice = "MCP · " + connection.client;
      } catch {
        notice = "MCP couldn’t make picks. Showing local text matches.";
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    } else {
      notice =
        "MCP connection ended. Using local text. Choose a client in Emoji settings.";
    }
  } else {
    const cancel = () =>
      void api.stickers.personalize(null).catch(() => undefined);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const result = await api.stickers.personalize({
        packId,
        targetIds,
        examples,
      });
      if (result) {
        predictions = result.predictions;
        source = result.learned ? "Pack vision" : "Local vision";
        notice = "Suggestions by " + source;
      } else notice = "No local model installed. Showing local text matches.";
    } catch {
      notice = "Local model unavailable. Showing local text matches.";
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  signal.throwIfAborted();
  const byId = new Map(predictions.map((p) => [p.stickerId, p.emojis]));
  const rank = createRanker(readAliases(packId), readHistory());
  const frequent = packFavorites(examples);
  const suggestions = new Map(
    stickers.map((s) => {
      const predicted = byId.get(s.id);
      const picks = predicted?.length
        ? predicted.slice(0, 3).map((emoji) => ({ emoji, reason: source }))
        : mergeSuggestions(
            rank(s.originalFileName),
            undefined,
            undefined,
            false,
            frequent,
          );
      return [s.id, picks] as const;
    }),
  );
  if (source && stickers.some((item) => !byId.get(item.id)?.length))
    notice += " · Local text used where the model had no match.";
  return { suggestions, notice };
}
export type ImportSuggestions = Awaited<ReturnType<typeof suggestAfterImport>>;
