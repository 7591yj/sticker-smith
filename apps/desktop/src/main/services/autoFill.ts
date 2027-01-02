import {
  directAgents,
  type AutoFillInput,
  type AutoFillResult,
  type StickerPackDetails,
} from "@sticker-smith/shared";
import {
  createRanker,
  mergeSuggestions,
  packFavorites,
  rankedEmoji,
} from "../../emojiSuggestions";
import type { LibraryService } from "./library/service";
import { preparePreviewBatch } from "./emojiPreviews";
import { predictLocal } from "./personalize";
import { askAgent } from "./emojiAgents";

function checkRevision(
  input: AutoFillInput,
  current: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (input.revision !== current)
    throw Error("The draft changed. Select the stickers again.");
}

function selection(
  input: AutoFillInput,
  details: StickerPackDetails,
  signal: AbortSignal,
) {
  checkRevision(input, details.pack.updatedAt, signal);
  const byId = new Map(details.stickers.map((s) => [s.id, s]));
  return input.stickerIds.map((id) => {
    const item = byId.get(id);
    if (
      !item?.sha256 ||
      item.emojiList.length ||
      (item.downloadState && item.downloadState !== "ready")
    )
      throw Error("Select only converted, untagged stickers.");
    return item;
  });
}

export async function suggestEmoji(
  library: Pick<LibraryService, "getPack" | "getPreviewStickers">,
  input: AutoFillInput,
  signal: AbortSignal,
  progress: (completed: number) => void,
  strict = false,
) {
  const { packId, limit } = input;
  const details = await library.getPack(packId, new Set(input.stickerIds));
  const targets = selection(input, details, signal);
  const result: AutoFillResult = {
    packId,
    assignments: [],
    source: "Local text",
  };
  if (input.source !== "local") {
    result.source = directAgents[input.source].label;
    for (let i = 0; i < targets.length; i += 6) {
      const targetsInBatch = targets.slice(i, i + 6);
      const batch = await preparePreviewBatch(
        library,
        details,
        targetsInBatch,
        signal,
        strict,
      );
      if (!batch.length) {
        progress(i + targetsInBatch.length);
        continue;
      }
      const choices = await askAgent(
        batch.map(({ image }) => image.data),
        signal,
        input.source,
        input.model,
      );
      batch.forEach((item, index) => {
        const emojis = rankedEmoji(choices[index], limit);
        if (emojis.length)
          result.assignments.push({ stickerId: item.id, emojis });
      });
      progress(i + targetsInBatch.length);
    }
  } else {
    const vision = await predictLocal(
      library,
      {
        packId,
        targetIds: input.stickerIds,
        examples: input.examples,
      },
      signal,
    ).catch(() => {
      throw Error(
        "Local vision failed. Check the installed model and Python runtime.",
      );
    });
    if (vision)
      result.source = vision.learned ? "Personalized vision" : "Local vision";
    const predictions = new Map(
      vision?.predictions.map((p) => [p.stickerId, p.emojis]),
    );
    const rank = createRanker(input.aliases, input.history);
    const frequent = packFavorites(input.examples);
    for (const item of targets) {
      const emojis = mergeSuggestions(
        rank(item.originalFileName),
        undefined,
        predictions.get(item.id),
        !!vision?.learned,
        frequent,
      )
        .slice(0, limit)
        .map((s) => s.emoji);
      if (emojis.length)
        result.assignments.push({ stickerId: item.id, emojis });
    }
  }
  // Read-only import predictions are matched to unchanged media at save time.
  signal.throwIfAborted();
  return result;
}

export async function autoFill(
  library: Pick<
    LibraryService,
    "getPack" | "getPreviewStickers" | "fillEmptyEmojis"
  >,
  input: AutoFillInput,
  signal: AbortSignal,
  progress: (completed: number) => void,
) {
  const result = await suggestEmoji(library, input, signal, progress, true);
  const { packId } = input;
  if (result.assignments.length) {
    await library.fillEmptyEmojis(
      { packId, assignments: result.assignments },
      (current) => checkRevision(input, current, signal),
    );
  } else {
    checkRevision(
      input,
      (await library.getPack(packId)).pack.updatedAt,
      signal,
    );
  }
  return result;
}
