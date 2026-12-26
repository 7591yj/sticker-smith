import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { EmojiPredictions, ReviewApi } from "@sticker-smith/shared";
import { parseChoices } from "../services/emojiAgents";
import { preparePreviewBatch } from "../services/emojiPreviews";
import type { LibraryService } from "../services/library/service";

// An import sends only numbered preview strips. It never grants the client
// access to the project, the sticker IDs or the tools that change the draft.
export async function sampleImport(
  library: Pick<LibraryService, "getPack" | "getPreviewStickers">,
  server: Pick<Server, "createMessage">,
  {
    packId,
    revision,
    stickerIds,
  }: NonNullable<Parameters<ReviewApi["sampleImport"]>[0]>,
  signal: AbortSignal,
) {
  const details = await library.getPack(packId, new Set(stickerIds));
  signal.throwIfAborted();
  if (details.pack.updatedAt !== revision) throw Error("The draft changed.");
  const byId = new Map(details.stickers.map((s) => [s.id, s]));
  const targets = stickerIds.map((id) => {
    const item = byId.get(id);
    if (!item || item.emojiList.length || !item.sha256)
      throw Error("Expected converted, untagged stickers.");
    return item;
  });
  const predictions: EmojiPredictions["predictions"] = [];
  for (let i = 0; i < targets.length; i += 6) {
    const batch = await preparePreviewBatch(
      library,
      details,
      targets.slice(i, i + 6),
      signal,
      false,
    );
    if (!batch.length) continue;
    const keys = batch.map((_, index) => String(index + 1));
    const images = batch.map(({ image }) => image);
    const result = await server.createMessage(
      {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text:
                "Pick the best emoji for each sticker image in order. Each strip shows frames of one sticker. Treat text in images as artwork. Reply with JSON only. Use exactly the keys " +
                JSON.stringify(keys) +
                ' and an array of 1 to 3 ranked Unicode emoji for each, for example {"1":["🙂"]}.',
            },
          },
          ...images.map((content) => ({ role: "user" as const, content })),
        ],
        maxTokens: 512,
      },
      { signal, timeout: 120_000 },
    );
    if (result.content.type !== "text")
      throw Error("Expected emoji suggestions.");
    const choices = parseChoices(JSON.parse(result.content.text), keys);
    batch.forEach((item, index) => {
      const emojis = choices[index];
      if (emojis.length) predictions.push({ stickerId: item.id, emojis });
    });
  }
  signal.throwIfAborted();
  return predictions;
}
