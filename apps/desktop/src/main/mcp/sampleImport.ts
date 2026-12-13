import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { EmojiPredictions, ReviewApi } from "@sticker-smith/shared";
import { parseChoices } from "../services/emojiAgents";
import { previewStrip, validatedMedia } from "../services/emojiPreviews";
import type { LibraryService } from "../services/library/service";

// An import sends only numbered preview strips. It never grants the client
// access to the project, the sticker IDs or the tools that change the draft.
export async function sampleImport(
  library: Pick<LibraryService, "getPack">,
  server: Pick<Server, "createMessage">,
  {
    packId,
    revision,
    stickerIds,
  }: NonNullable<Parameters<ReviewApi["sampleImport"]>[0]>,
  signal: AbortSignal,
) {
  async function check() {
    const details = await library.getPack(packId);
    signal.throwIfAborted();
    if (details.pack.updatedAt !== revision) throw Error("The draft changed.");
    return details;
  }
  const details = await check();
  const byId = new Map(details.stickers.map((s) => [s.id, s]));
  const targets = stickerIds.map((id) => {
    const item = byId.get(id);
    if (!item || item.emojiList.length || !item.sha256)
      throw Error("Expected converted, untagged stickers.");
    return item;
  });
  const predictions: EmojiPredictions["predictions"] = [];
  for (let i = 0; i < targets.length; i += 6) {
    const batch = targets.slice(i, i + 6);
    const keys = batch.map((_, index) => String(index + 1));
    const images = [];
    for (const item of batch) {
      signal.throwIfAborted();
      const { output, backend } = await validatedMedia(details, item);
      images.push(await previewStrip(output, backend));
    }
    await check();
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
