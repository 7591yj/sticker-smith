import { z } from "zod";

import { unicodeEmojiSet } from "../emojiCatalog";
import { supportedMediaKinds } from "../types";

const rgiEmojiPattern = new RegExp("^\\p{RGI_Emoji}$", "v");

function isTelegramCompatibleEmoji(value: string) {
  const trimmed = value.trim();
  return unicodeEmojiSet.has(trimmed) || rgiEmojiPattern.test(trimmed);
}

export const packIdSchema = z.string().min(1);
export const stickerIdSchema = z.string().min(1);
export const mediaKindSchema = z.enum(supportedMediaKinds);
export const conversionModeSchema = z.enum(["icon", "sticker"]);
export const telegramAuthModeSchema = z.enum(["user"]);
export const emojiSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .refine(isTelegramCompatibleEmoji, {
    message: "Expected a Telegram-compatible emoji.",
  });
export const emojiListSchema = z.array(emojiSchema).max(20);
const storedEmojiSchema = z.string().trim().min(1).max(32);
const storedEmojiListSchema = z.array(storedEmojiSchema).max(20);
export const telegramRequiredEmojiListSchema = emojiListSchema.min(1);
export const telegramShortNameSchema = z
  .string()
  .trim()
  .min(5)
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/);

export const telegramPublicationReceiptSchema = z.object({
  id: z.string().min(1),
  signature: z.string().min(1),
  coverDone: z.boolean(),
});

export const webmProbeSchema = z.object({
  streams: z
    .array(
      z.object({
        codec_name: z.string(),
        width: z.number().positive(),
        height: z.number().positive(),
        avg_frame_rate: z.string(),
        nb_read_frames: z.coerce.number().positive(),
      }),
    )
    .length(1),
  format: z.object({
    format_name: z.string(),
    duration: z.coerce.number().positive(),
  }),
});

export const conversionTaskSchema = z.object({
  stickerId: stickerIdSchema,
  sourcePath: z.string().min(1),
  mode: conversionModeSchema,
  outputPath: z
    .string()
    .min(1)
    .regex(/\.webm$/i),
});

export const importConversionTaskSchema = z.object({
  sourcePath: z.string().min(1),
  originalFileName: z.string().min(1),
  outputPath: z
    .string()
    .min(1)
    .regex(/\.webm$/i),
});

export const downloadStateSchema = z.enum([
  "missing",
  "queued",
  "downloading",
  "ready",
  "failed",
]);

export const telegramStickerMetadataSchema = z
  .object({
    stickerId: z.string().min(1),
    fileId: z.string().nullable(),
    fileUniqueId: z.string().nullable(),
    position: z.number().int().nonnegative(),
    baselineStickerHash: z.string().min(1).nullable(),
    baselineEmojiHash: z.string().min(1).nullable().optional(),
  })
  .strict();

export const telegramPackSummarySchema = z
  .object({
    stickerSetId: z.string().min(1),
    shortName: z.string(),
    title: z.string(),
    format: z.enum(["video", "static", "animated", "mixed", "unknown"]),
    thumbnailPath: z.string().nullable().optional(),
    syncState: z.enum(["idle", "syncing", "stale", "error", "unsupported"]),
    lastSyncedAt: z.string().nullable(),
    lastSyncError: z.string().nullable(),
    publishedFromLocalPackId: z.string().nullable(),
    dirty: z.boolean().optional(),
    coverChanged: z.boolean().optional(),
    baselineTitle: z.string().optional(),
    pendingRemovals: z.array(telegramStickerMetadataSchema).optional(),
  })
  .strict();

export const stickerItemSchema = z
  .object({
    id: stickerIdSchema,
    packId: packIdSchema,
    order: z.number().int().nonnegative(),
    relativePath: z
      .string()
      .min(1)
      .regex(/\.webm$/i),
    sourceRelativePath: z.string().min(1).optional(),
    pendingIcon: z.boolean().optional(),
    originalFileName: z.string().min(1).nullable(),
    emojiList: storedEmojiListSchema,
    sizeBytes: z.number().int().nonnegative(),
    sha256: z.string().min(1).nullable(),
    importedAt: z.string().min(1),
    updatedAt: z.string().min(1),
    downloadState: downloadStateSchema.optional(),
    telegram: telegramStickerMetadataSchema.optional(),
  })
  .strict();

export const stickerPackRecordSchema = z
  .object({
    schemaVersion: z.literal(4),
    id: packIdSchema,
    source: z.enum(["local", "telegram"]),
    name: z.string().min(1),
    slug: z.string().min(1),
    iconStickerId: stickerIdSchema.nullable(),
    telegramShortName: z.string().nullable().optional(),
    telegram: telegramPackSummarySchema.optional(),
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
    stickers: z.array(stickerItemSchema),
  })
  .strict();

export const conversionJobRequestSchema = z.object({
  jobId: z.string().min(1),
  outputRoot: z.string().min(1),
  tasks: z.array(conversionTaskSchema),
});

export const conversionJobEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("job_started"),
    jobId: z.string().min(1),
    taskCount: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("sticker_started"),
    jobId: z.string().min(1),
    stickerId: stickerIdSchema,
    mode: conversionModeSchema,
  }),
  z.object({
    type: z.literal("sticker_completed"),
    jobId: z.string().min(1),
    stickerId: stickerIdSchema,
    mode: conversionModeSchema,
    outputPath: z.string().min(1),
    sizeBytes: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("sticker_failed"),
    jobId: z.string().min(1),
    stickerId: stickerIdSchema,
    mode: conversionModeSchema,
    error: z.string().min(1),
  }),
  z.object({
    type: z.literal("job_finished"),
    jobId: z.string().min(1),
    successCount: z.number().int().nonnegative(),
    failureCount: z.number().int().nonnegative(),
  }),
]);

// The March beta stored sources and outputs independently. Decode in memory
// until the first edit, so opening an old library never rewrites it.
const betaPackSchema = stickerPackRecordSchema
  .omit({ schemaVersion: true, stickers: true, iconStickerId: true })
  .extend({
    schemaVersion: z.literal(3),
    iconAssetId: z.string().nullable(),
    assets: z.array(
      stickerItemSchema
        .pick({
          id: true,
          packId: true,
          order: true,
          originalFileName: true,
          emojiList: true,
          importedAt: true,
          downloadState: true,
        })
        .extend({
          relativePath: z.string().min(1),
          telegram: telegramStickerMetadataSchema
            .omit({ baselineStickerHash: true })
            .extend({ baselineOutputHash: z.string().nullable() })
            .strip()
            .optional(),
        })
        .strip(),
    ),
    outputs: z.array(
      stickerItemSchema
        .pick({
          relativePath: true,
          sizeBytes: true,
          sha256: true,
          updatedAt: true,
        })
        .extend({
          sourceAssetId: z.string(),
          mode: conversionModeSchema,
        })
        .strip(),
    ),
  });

export function parseStoredPack(value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    !("schemaVersion" in value) ||
    value.schemaVersion !== 3
  )
    return stickerPackRecordSchema.parse(value);
  const { assets, outputs, iconAssetId, ...pack } = betaPackSchema.parse(value);
  const stickers = assets.map(({ telegram, relativePath, ...asset }) => {
    const mode = asset.id === iconAssetId ? "icon" : "sticker";
    const output = outputs.find(
      (o) => o.sourceAssetId === asset.id && o.mode === mode,
    );
    const { baselineOutputHash, ...remote } = telegram ?? {};
    return {
      ...asset,
      sourceRelativePath: relativePath,
      relativePath: output?.relativePath ?? `${asset.id}.webm`,
      sizeBytes: output?.sizeBytes ?? 0,
      sha256: output?.sha256 ?? null,
      updatedAt: output?.updatedAt ?? asset.importedAt,
      downloadState: output ? "ready" : "missing",
      telegram: telegram
        ? { ...remote, baselineStickerHash: baselineOutputHash }
        : undefined,
    };
  });
  return stickerPackRecordSchema.parse({
    ...pack,
    schemaVersion: 4,
    iconStickerId: iconAssetId,
    stickers,
  });
}
