import { z } from "zod";
import type { suggestionSchema } from "./schema/emojiPreferences";
import { packIdSchema } from "./schema/base";

export const accessSchema = z
  .object({
    packId: packIdSchema,
    access: z.enum(["none", "draft", "media", "suggest"]),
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
  }[];
  grants: z.infer<typeof accessSchema>[];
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
}

export const connectionSchema = z
  .object({ connectionId: z.string().uuid() })
  .strict();
export const shareSchema = accessSchema.extend(connectionSchema.shape);

export interface ReviewApi {
  launchConfig: () => Promise<{ command: string; args: string[] }>;
  state: () => Promise<ReviewConnection | null>;
  disconnect: (input: z.infer<typeof connectionSchema>) => Promise<void>;
  setAccess: (input: z.infer<typeof shareSchema>) => Promise<void>;
  inspect: (input: z.infer<typeof planSchema>) => Promise<ReleaseReview>;
  approve: (input: z.infer<typeof approvalSchema>) => Promise<void>;
  decline: (input: z.infer<typeof planSchema>) => Promise<void>;
  subscribe: (listener: (packId?: string) => void) => () => void;
}
