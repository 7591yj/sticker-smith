import { z } from "zod";

import {
  emojiListSchema,
  trimSchema,
  exportProfileSchema,
  packIdSchema,
  stickerIdSchema,
  telegramRequiredEmojiListSchema,
  telegramShortNameSchema,
} from "./base";

export const createPackSchema = z.object({
  name: z.string().min(1),
});

export const renamePackSchema = z.object({
  packId: packIdSchema,
  name: z.string().min(1),
});

export const deletePackSchema = z.object({
  packId: packIdSchema,
});

export const setPackIconSchema = z.object({
  packId: packIdSchema,
  stickerId: stickerIdSchema.nullable(),
});

export const setPackTelegramShortNameSchema = z.object({
  packId: packIdSchema,
  shortName: telegramShortNameSchema.nullable(),
});

export const importFilesSchema = z.object({
  packId: packIdSchema,
  filePaths: z.array(z.string().min(1)).optional(),
});

export const importDirectorySchema = z.object({
  packId: packIdSchema,
  directoryPath: z.string().min(1).optional(),
});

export const renameStickerSchema = z.object({
  packId: packIdSchema,
  stickerId: stickerIdSchema,
  nextRelativePath: z.string().min(1),
});

export const renameManyStickersSchema = z.object({
  packId: packIdSchema,
  stickerIds: z.array(stickerIdSchema).min(1),
  baseName: z.string().trim().min(1),
});

export const setStickerEmojisSchema = z.object({
  packId: packIdSchema,
  stickerId: stickerIdSchema,
  emojis: emojiListSchema,
});

const reorderTarget = z.object({
  packId: packIdSchema,
  beforeStickerId: stickerIdSchema.nullable(),
});

export const reorderSingleStickerSchema = reorderTarget
  .extend({
    stickerId: stickerIdSchema,
  })
  .strict();
export const reorderStickerSchema = z.union([
  reorderSingleStickerSchema,
  reorderTarget
    .extend({ stickerIds: z.array(stickerIdSchema).min(1) })
    .strict(),
]);

export const setManyStickerEmojisSchema = z.object({
  packId: packIdSchema,
  stickerIds: z.array(stickerIdSchema).min(1),
  emojis: emojiListSchema,
});

export const fillEmptyEmojisSchema = z.object({
  packId: packIdSchema,
  assignments: z
    .array(
      z.object({
        stickerId: stickerIdSchema,
        emojis: telegramRequiredEmojiListSchema,
        expectedSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      }),
    )
    .min(1),
});

export type FillEmptyEmojisInput = z.infer<typeof fillEmptyEmojisSchema>;

export const moveStickerSchema = z.object({
  packId: packIdSchema,
  stickerId: stickerIdSchema,
  nextDirectory: z.string(),
});

export const deleteStickerSchema = z.object({
  packId: packIdSchema,
  stickerId: stickerIdSchema,
});

export const deleteManyStickersSchema = z.object({
  packId: packIdSchema,
  stickerIds: z.array(stickerIdSchema).min(1),
});

export const convertSchema = z.object({
  trim: trimSchema.nullable().optional(),
  packId: packIdSchema,
  stickerIds: z.array(stickerIdSchema).min(1),
});

export const listStickersSchema = z.object({
  packId: packIdSchema,
});

export const getPackSchema = listStickersSchema.extend({
  stickerIds: z.array(stickerIdSchema).min(1).optional(),
});

export const revealStickerSchema = z.object({
  packId: packIdSchema,
  relativePath: z.string().min(1).optional(),
});

export const exportStickerFolderSchema = z.object({
  profile: exportProfileSchema.optional(),
  packId: packIdSchema,
});

export const setTelegramTdlibParametersSchema = z.object({
  apiId: z.string().min(1),
  apiHash: z.string().min(1),
});

export const setTelegramPhoneNumberSchema = z.object({
  phoneNumber: z.string().min(1),
});

export const submitTelegramCodeSchema = z.object({
  code: z.string().min(1),
});

export const submitTelegramPasswordSchema = z.object({
  password: z.string().min(1),
});

export const syncOwnedTelegramPacksSchema = z.object({});

export const downloadTelegramPackMediaSchema = z.object({
  packId: packIdSchema,
});

export const publishLocalPackSchema = z.object({
  revision: z.string().optional(),
  packId: packIdSchema,
  title: z.string().trim().min(1),
  shortName: telegramShortNameSchema,
});

export const reviewReferenceSchema = z.object({
  revision: z.string().min(1),
  fingerprint: z.string().min(1),
});
export const resolveReviewSchema = reviewReferenceSchema.extend({
  packId: packIdSchema,
  choices: z.record(z.enum(["project", "telegram"])),
});
export const packRevisionSchema = z.object({
  packId: packIdSchema,
  revision: z.string().min(1),
});
export const telegramTitleSchema = packRevisionSchema.extend({
  title: z.string().trim().min(1).max(64).nullable(),
});
export const updateTelegramPackSchema = z.object({
  review: reviewReferenceSchema,
  packId: packIdSchema,
});
