import type {
  directAgents,
  DirectAgent,
  AutoFillInput,
  EmojiPredictions,
  PersonalizeInput,
  FillEmptyEmojisInput,
} from "./schema";
import type {
  ConversionJobEvent,
  TelegramReview,
  ResolveReviewInput,
  TelegramTitleInput,
  PackRevisionInput,
  ExportProfile,
  ConvertInput,
  DeleteStickerInput,
  DeleteManyStickersInput,
  ImportResult,
  LibraryConfig,
  MoveStickerInput,
  PublishLocalPackInput,
  ReorderStickerInput,
  RenameStickerInput,
  RenameManyStickersInput,
  SetTelegramPhoneNumberInput,
  SetPackTelegramShortNameInput,
  SetTelegramTdlibParametersInput,
  SetStickerEmojisInput,
  SetManyStickerEmojisInput,
  StickerItem,
  StickerPack,
  StickerPackDetails,
  SubmitTelegramCodeInput,
  SubmitTelegramPasswordInput,
  TelegramEvent,
  TelegramState,
  UpdateTelegramPackInput,
} from "./types";

export type AutoFillResult = FillEmptyEmojisInput & {
  source:
    | (typeof directAgents)[DirectAgent]["label"]
    | "Local vision"
    | "Personalized vision"
    | "Local text";
};

export interface StickerSmithApi {
  review?: import("./review").ReviewApi;
  onMenuCommand: (listener: (shortcut: string) => void) => () => void;
  settings: {
    getConfig: () => Promise<LibraryConfig>;
  };
  telegram: {
    getState: () => Promise<TelegramState>;
    submitTdlibParameters: (
      input: SetTelegramTdlibParametersInput,
    ) => Promise<TelegramState>;
    submitPhoneNumber: (
      input: SetTelegramPhoneNumberInput,
    ) => Promise<TelegramState>;
    submitCode: (input: SubmitTelegramCodeInput) => Promise<TelegramState>;
    submitPassword: (
      input: SubmitTelegramPasswordInput,
    ) => Promise<TelegramState>;
    logout: () => Promise<TelegramState>;
    reset: () => Promise<TelegramState>;
    syncOwnedPacks: () => Promise<void>;
    getPacksWithPendingEdits: () => Promise<{ packId: string; name: string }[]>;
    downloadPackMedia: (input: { packId: string }) => Promise<void>;
    unlockUnsentDraft: (input: PackRevisionInput) => Promise<void>;
    publishLocalPack: (input: PublishLocalPackInput) => Promise<void>;
    review: (input: { packId: string }) => Promise<TelegramReview>;
    resolveReview: (input: ResolveReviewInput) => Promise<StickerPackDetails>;
    updateTelegramPack: (input: UpdateTelegramPackInput) => Promise<void>;
    subscribe: (listener: (event: TelegramEvent) => void) => () => void;
  };
  packs: {
    list: () => Promise<StickerPack[]>;
    create: (input: { name: string }) => Promise<StickerPack>;
    createFromFiles: () => Promise<StickerPackDetails | null>;
    createFromDirectory: () => Promise<StickerPackDetails | null>;
    rename: (input: { packId: string; name: string }) => Promise<StickerPack>;
    delete: (input: { packId: string }) => Promise<void>;
    get: (packId: string, stickerIds?: string[]) => Promise<StickerPackDetails>;
    setTelegramTitle: (
      input: TelegramTitleInput,
    ) => Promise<StickerPackDetails>;
    undo: (input: PackRevisionInput) => Promise<StickerPackDetails>;
    redo: (input: PackRevisionInput) => Promise<StickerPackDetails>;
    setTelegramShortName: (
      input: SetPackTelegramShortNameInput,
    ) => Promise<StickerPack>;
    setIcon: (input: {
      packId: string;
      stickerId: string | null;
    }) => Promise<StickerPack>;
    chooseIcon: (input: {
      packId: string;
    }) => Promise<StickerPackDetails | null>;
  };
  stickers: {
    importFiles: (input: {
      packId: string;
      filePaths?: string[];
    }) => Promise<ImportResult>;
    importDirectory: (input: {
      packId: string;
      directoryPath?: string;
    }) => Promise<ImportResult>;
    setEmojis: (input: SetStickerEmojisInput) => Promise<StickerPackDetails>;
    suggestEmoji: (input: AutoFillInput) => Promise<AutoFillResult | null>;
    autoFill: (input: AutoFillInput) => Promise<AutoFillResult | null>;
    cancelAutoFill: (jobId: string) => Promise<void>;
    onAutoFillProgress: (listener: (jobId: string, completed: number) => void) => () => void;
    personalize: (input: PersonalizeInput | null, scope?: "import") => Promise<EmojiPredictions | null>;
    fillEmptyEmojis: (input: FillEmptyEmojisInput) => Promise<StickerPackDetails>;
    undoEmojiFill: (input: FillEmptyEmojisInput) => Promise<StickerPackDetails>;
    setEmojisMany: (
      input: SetManyStickerEmojisInput,
    ) => Promise<StickerPackDetails>;
    reorder: (input: ReorderStickerInput) => Promise<StickerPackDetails>;
    rename: (input: RenameStickerInput) => Promise<StickerPackDetails>;
    renameMany: (input: RenameManyStickersInput) => Promise<StickerPackDetails>;
    move: (input: MoveStickerInput) => Promise<StickerPackDetails>;
    delete: (input: DeleteStickerInput) => Promise<StickerPackDetails>;
    deleteMany: (input: DeleteManyStickersInput) => Promise<StickerPackDetails>;
    revealInFolder: (input: {
      packId: string;
      relativePath?: string;
    }) => Promise<void>;
    exportFolder: (input: {
      packId: string;
      profile?: ExportProfile;
    }) => Promise<string | null>;
  };
  conversion: {
    convert: (input: ConvertInput) => Promise<StickerPackDetails>;
    convertSelected: (
      input: ConvertInput,
    ) => Promise<Pick<StickerItem, "id" | "trim">[]>;
    subscribe: (listener: (event: ConversionJobEvent) => void) => () => void;
  };
}
