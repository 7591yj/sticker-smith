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

export const autoFillIdSchema = z.string().uuid();
export const fillLimitSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);
const selection = z
  .object({
    jobId: autoFillIdSchema,
    packId: packIdSchema,
    revision: z.string().min(1),
    stickerIds: personalizeSchema.shape.targetIds.refine(
      (ids) => new Set(ids).size === ids.length,
    ),
    limit: fillLimitSchema,
  })
  .strict();

export const directAgentSchema = z.enum(["codex", "claude"]);
export type DirectAgent = z.infer<typeof directAgentSchema>;
export const directAgents = {
  codex: { label: "Codex", recipient: "OpenAI", initialModel: "gpt-6.3-astra" },
  claude: { label: "Claude Code", recipient: "Anthropic", initialModel: "" },
} as const satisfies Record<
  DirectAgent,
  { label: string; recipient: string; initialModel: string }
>;
export const agentModelSchema = z
  .string()
  .max(128)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/);

// Keep local learning data out of requests to a remote provider.
export const autoFillSchema = z.discriminatedUnion("source", [
  selection.extend({
    source: z.literal("local"),
    examples: packLearningSchema.shape.examples,
    aliases: packAliasesSchema,
    history: emojiHistorySchema,
  }),
  selection.extend({
    source: directAgentSchema,
    model: agentModelSchema.optional(),
    sharePreviews: z.literal(true),
  }),
]);
export type AutoFillInput = z.infer<typeof autoFillSchema>;
