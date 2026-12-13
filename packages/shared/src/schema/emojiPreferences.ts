import { z } from "zod";
import {
  emojiSchema,
  packIdSchema,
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

export const packLearningSchema = z.object({
  enabled: z.boolean(),
  examples: z
    .array(
      z.object({
        stickerId: stickerIdSchema,
        emojis: telegramRequiredEmojiListSchema,
      }),
    )
    .max(50),
});

export const personalizeSchema = z
  .object({
    packId: packIdSchema,
    examples: packLearningSchema.shape.examples,
    targetIds: z.array(stickerIdSchema).min(1).max(500),
  })
  .strict();

export const suggestionSchema = z
  .object({
    stickerId: stickerIdSchema,
    emojis: telegramRequiredEmojiListSchema.max(3),
  })
  .strict();

export const predictionSchema = z.object({
  learned: z.number().int().min(0).max(50),
  predictions: z.array(suggestionSchema).max(500),
});

export type PersonalizeInput = z.infer<typeof personalizeSchema>;
export type EmojiPredictions = z.infer<typeof predictionSchema>;
