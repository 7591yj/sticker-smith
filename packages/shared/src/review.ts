import { z } from "zod";
import { fillLimitSchema, type suggestionSchema } from "./schema/emojiPreferences";
import { packIdSchema, stickerIdSchema } from "./schema/base";
import type { FillEmptyEmojisInput } from "./schema/mutations";

export const accessSchema = z
  .object({
    packId: packIdSchema,
    access: z.enum(["none", "draft", "media", "suggest"]),
  })
  .strict();

const selectionAccessSchema = z
  .object({
    packId: packIdSchema,
    access: z.literal("selected"),
    fillLimit: fillLimitSchema.optional(),
    revision: z.string().min(1),
    stickerIds: z
      .array(stickerIdSchema)
      .min(1)
      .max(500)
      .refine((ids) => new Set(ids).size === ids.length),
  })
  .strict();

export const planSchema = z.object({ planId: z.string().uuid() }).strict();
export const approvalSchema = planSchema.extend({
  reviewId: z.string().uuid(),
});

export interface ReviewState {
  emojiSuggestions?: {
    packId: string;
    revision: string;
    suggestions: z.infer<typeof suggestionSchema>[];
    complete?: boolean;
  }[];
  grants: (
    | z.infer<typeof accessSchema>
    | z.infer<typeof selectionAccessSchema>
  )[];
  plans: {
    planId: string;
    packId: string;
    title: string;
    shortName: string;
    expiresAt: number;
    status: "pending" | "expired" | "declined" | "sending" | "sent" | "failed";
  }[];
}

export interface ReleaseReview {
  reviewId: string;
  account: string;
  operation: "Create" | "Update" | "Resume";
  previousTitle?: string;
  setId?: string;
  cover: "Keep" | "Set" | "Remove" | "Default";
  coverPath?: string;
  coverHash?: string;
  removals: { position: number; id: string; emojis: string[] }[];
  stickers: {
    path: string;
    hash: string;
    action: "Add" | "Replace" | "Keep";
    emojis: string[];
    before?: { position: number; id: string; emojis: string[] };
  }[];
}

export interface ReviewConnection extends ReviewState {
  connectionId: string;
  client: string;
  attached: boolean;
  sampling?: boolean;
}

export const connectionSchema = z
  .object({ connectionId: z.string().uuid() })
  .strict();
export const shareSchema = z.discriminatedUnion("access", [
  accessSchema.extend(connectionSchema.shape),
  selectionAccessSchema.extend(connectionSchema.shape),
]);
export const applySelectionSchema = connectionSchema.extend({
  packId: packIdSchema,
  revision: z.string().min(1),
});

export const sampleImportSchema = applySelectionSchema.extend({
  stickerIds: selectionAccessSchema.shape.stickerIds,
});

export interface ReviewApi {
  sampleImport: (
    input: z.infer<typeof sampleImportSchema> | null,
  ) => Promise<z.infer<typeof suggestionSchema>[]>;
  launchConfig: () => Promise<{ command: string; args: string[] }>;
  state: () => Promise<ReviewConnection | null>;
  disconnect: (input: z.infer<typeof connectionSchema>) => Promise<void>;
  setAccess: (input: z.infer<typeof shareSchema>) => Promise<void>;
  applySelection: (
    input: z.infer<typeof applySelectionSchema>,
  ) => Promise<FillEmptyEmojisInput>;
  inspect: (input: z.infer<typeof planSchema>) => Promise<ReleaseReview>;
  approve: (input: z.infer<typeof approvalSchema>) => Promise<void>;
  decline: (input: z.infer<typeof planSchema>) => Promise<void>;
  subscribe: (listener: (packId?: string) => void) => () => void;
}
