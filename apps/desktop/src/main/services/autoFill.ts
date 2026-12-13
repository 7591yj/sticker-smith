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
import { previewStrip, validatedMedia } from "./emojiPreviews";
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
  library: Pick<LibraryService, "getPack">,
  input: AutoFillInput,
  signal: AbortSignal,
  progress: (completed: number) => void,
) {
  const { packId, limit } = input;
  const details = await library.getPack(packId);
  const targets = selection(input, details, signal);
  const result: AutoFillResult = {
    packId,
    assignments: [],
    source: "Local text",
  };
  if (input.source !== "local") {
    result.source = directAgents[input.source].label;
    for (let i = 0; i < targets.length; i += 6) {
      const batch = targets.slice(i, i + 6);
      const previews = [];
      for (const item of batch) {
        signal.throwIfAborted();
        try {
          const { output, backend } = await validatedMedia(details, item);
          previews.push((await previewStrip(output, backend)).data);
        } catch {
          throw Error(
            "A selected preview changed or could not be decoded. Recheck the pack.",
          );
        }
      }
      checkRevision(
        input,
        (await library.getPack(packId)).pack.updatedAt,
        signal,
      );
      const choices = await askAgent(
        previews,
        signal,
        input.source,
        input.model,
      );
      batch.forEach((item, index) => {
        const emojis = rankedEmoji(choices[index], limit);
        if (emojis.length)
          result.assignments.push({ stickerId: item.id, emojis });
      });
      progress(i + batch.length);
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
  library: Pick<LibraryService, "getPack" | "fillEmptyEmojis">,
  input: AutoFillInput,
  signal: AbortSignal,
  progress: (completed: number) => void,
) {
  const result = await suggestEmoji(library, input, signal, progress);
  const { packId } = input;
  checkRevision(input, (await library.getPack(packId)).pack.updatedAt, signal);
  if (result.assignments.length) {
    await library.fillEmptyEmojis(
      { packId, assignments: result.assignments },
      (current) => checkRevision(input, current, signal),
    );
  }
  return result;
}
