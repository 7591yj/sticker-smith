import { z } from "zod";
import {
  emojiSchema,
  stickerIdSchema,
  telegramRequiredEmojiListSchema,
} from "./base";

const word = z.string().min(1).max(64);

export const packAliasesSchema = z.array(
  z.object({ word, emoji: emojiSchema }),
);
export const emojiHistorySchema = z.object({
  enabled: z.boolean(),
  examples: z
    .array(
      z.object({
        stickerId: stickerIdSchema,
        words: z.array(word).max(12),
        emojis: telegramRequiredEmojiListSchema,
      }),
    )
    .max(500),
});
