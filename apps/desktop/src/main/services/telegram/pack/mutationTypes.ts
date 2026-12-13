import type { TelegramRemoteStickerSet } from "../tdlib/types";
import type { StickerPackDetails } from "@sticker-smith/shared";
import type {
  TelegramSyncService,
  TelegramSyncServiceOptions,
} from "../sync/service";

export interface TelegramPackMutationServiceOptions extends TelegramSyncServiceOptions {
  syncService: TelegramSyncService;
  review?: {
    details: StickerPackDetails;
    verifyReceipt: (prior: { id: string; coverDone: boolean } | null) => void;
    verifyRemote: (remote: TelegramRemoteStickerSet) => void;
    beforeWrite: (
      upload?: "create" | "cover" | "add" | "replace",
    ) => Promise<void>;
    confirmUpload: () => Promise<void>;
  };
}

export type PackSticker = StickerPackDetails["stickers"][number];
