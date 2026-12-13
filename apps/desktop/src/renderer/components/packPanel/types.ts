import type { ReactNode } from "react";
import type {
  StickerPack,
  StickerPackDetails,
  PublishLocalPackInput,
  UpdateTelegramPackInput,
} from "@sticker-smith/shared";

export interface PackPanelProps {
  activity?: ReactNode;
  compactInspector?: { open: boolean; onChange: (open: boolean) => void };
  packAlerts?: {
    name: string;
    id: string;
    action: string;
    disabled: boolean;
    open: () => void;
  }[];
  onImported?: (details: StickerPackDetails, stickerIds: string[]) => void;
  onShowSidebar?: () => void;
  reviewRequested?: boolean;
  onDismissReview?: () => void;
  onConnect?: () => void;
  details: StickerPackDetails | null;
  converting: boolean;
  telegramConnected: boolean;
  telegramPublishing: boolean;
  telegramUpdating: boolean;
  setDetails: (d: StickerPackDetails | null) => void;
  refreshDetails: (packId: string) => Promise<StickerPackDetails>;
  refreshPacks: () => Promise<StickerPack[]>;
  setSelectedPackId: (id: string | null) => void;
  onPublishLocalPack: (input: PublishLocalPackInput) => Promise<unknown>;
  onDownloadTelegramPackMedia: (input: { packId: string }) => Promise<unknown>;
  onUpdateTelegramPack: (input: UpdateTelegramPackInput) => Promise<unknown>;
}
