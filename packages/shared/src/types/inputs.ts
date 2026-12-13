import type { z } from "zod";
import type {
  resolveReviewSchema,
  reorderStickerSchema,
  telegramTitleSchema,
  packRevisionSchema,
  updateTelegramPackSchema,
} from "../schema/mutations";
import type { PackId, StickerId, StickerItem, Trim } from "./base";

export interface ImportResult {
  imported: StickerItem[];
  skipped: string[];
}

export interface RenameStickerInput {
  packId: PackId;
  stickerId: StickerId;
  nextRelativePath: string;
}

export interface RenameManyStickersInput {
  packId: PackId;
  stickerIds: StickerId[];
  baseName: string;
}

export interface SetStickerEmojisInput {
  packId: PackId;
  stickerId: StickerId;
  emojis: string[];
}

export type ReorderStickerInput = z.infer<typeof reorderStickerSchema>;

export interface SetManyStickerEmojisInput {
  packId: PackId;
  stickerIds: StickerId[];
  emojis: string[];
}

export interface SetTelegramTdlibParametersInput {
  apiId: string;
  apiHash: string;
}

export interface SetTelegramPhoneNumberInput {
  phoneNumber: string;
}

export interface SubmitTelegramCodeInput {
  code: string;
}

export interface SubmitTelegramPasswordInput {
  password: string;
}

export interface SyncTelegramPackInput {
  packId: PackId;
}

export interface PublishLocalPackInput {
  revision?: string;
  packId: PackId;
  title: string;
  shortName: string;
}

export interface SetPackTelegramShortNameInput {
  packId: PackId;
  shortName: string | null;
}

export type UpdateTelegramPackInput = z.infer<typeof updateTelegramPackSchema>;
export type ResolveReviewInput = z.infer<typeof resolveReviewSchema>;
export type PackRevisionInput = z.infer<typeof packRevisionSchema>;
export type TelegramTitleInput = z.infer<typeof telegramTitleSchema>;

export interface MoveStickerInput {
  packId: PackId;
  stickerId: StickerId;
  nextDirectory: string;
}

export interface DeleteStickerInput {
  packId: PackId;
  stickerId: StickerId;
}

export interface DeleteManyStickersInput {
  packId: PackId;
  stickerIds: StickerId[];
}

export interface ConvertInput {
  trim?: Trim | null;
  packId: PackId;
  stickerIds: StickerId[];
}
