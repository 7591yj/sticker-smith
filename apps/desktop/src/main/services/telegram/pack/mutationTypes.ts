import type { StickerPackDetails } from "@sticker-smith/shared";
import type {
  TelegramSyncService,
  TelegramSyncServiceOptions,
} from "../sync/service";

export interface TelegramPackMutationServiceOptions extends TelegramSyncServiceOptions {
  syncService: TelegramSyncService;
}

export type PackSticker = StickerPackDetails["stickers"][number];
