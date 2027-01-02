import { contextBridge, ipcRenderer } from "electron";

import type {
  ConversionJobEvent,
  ConvertInput,
  DeleteStickerInput,
  DeleteManyStickersInput,
  ImportResult,
  MoveStickerInput,
  PublishLocalPackInput,
  ReorderStickerInput,
  RenameStickerInput,
  RenameManyStickersInput,
  SetPackTelegramShortNameInput,
  SetTelegramPhoneNumberInput,
  SetTelegramTdlibParametersInput,
  SetStickerEmojisInput,
  SetManyStickerEmojisInput,
  StickerSmithApi,
  StickerPack,
  StickerPackDetails,
  SubmitTelegramCodeInput,
  SubmitTelegramPasswordInput,
  TelegramEvent,
  TelegramState,
  UpdateTelegramPackInput,
} from "@sticker-smith/shared";

const stickerSmith: StickerSmithApi = {
  review: {
    sampleImport: (input) => ipcRenderer.invoke("review.sampleImport", input),
    launchConfig: () => ipcRenderer.invoke("review.launchConfig"),
    state: () => ipcRenderer.invoke("review.state"),
    disconnect: (input) => ipcRenderer.invoke("review.disconnect", input),
    setAccess: (input) => ipcRenderer.invoke("review.setAccess", input),
    applySelection: (input) => ipcRenderer.invoke("review.applySelection", input),
    inspect: (input) => ipcRenderer.invoke("review.inspect", input),
    approve: (input) => ipcRenderer.invoke("review.approve", input),
    decline: (input) => ipcRenderer.invoke("review.decline", input),
    subscribe: (listener) => {
      const wrapped = (_event: unknown, packId?: string) => listener(packId);
      ipcRenderer.on("review.changed", wrapped);
      return () => {
        ipcRenderer.off("review.changed", wrapped);
      };
    },
  },
  onMenuCommand(listener) {
    const handle = (_event: unknown, shortcut: string) => {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        (active.isContentEditable ||
          active.matches("textarea,input:not([type=range])")) &&
        ["a", "z", "shift+z"].includes(shortcut)
      ) {
        ipcRenderer.send("workspace.textEdit", shortcut);
        return;
      }
      listener(shortcut);
    };
    ipcRenderer.on("workspace.command", handle);
    return () => {
      ipcRenderer.removeListener("workspace.command", handle);
    };
  },
  settings: {
    getConfig: () => ipcRenderer.invoke("settings.getConfig"),
  },
  telegram: {
    getState: (): Promise<TelegramState> =>
      ipcRenderer.invoke("telegram.getState"),
    submitTdlibParameters: (
      input: SetTelegramTdlibParametersInput,
    ): Promise<TelegramState> =>
      ipcRenderer.invoke("telegram.submitTdlibParameters", input),
    submitPhoneNumber: (
      input: SetTelegramPhoneNumberInput,
    ): Promise<TelegramState> =>
      ipcRenderer.invoke("telegram.submitPhoneNumber", input),
    submitCode: (input: SubmitTelegramCodeInput): Promise<TelegramState> =>
      ipcRenderer.invoke("telegram.submitCode", input),
    submitPassword: (
      input: SubmitTelegramPasswordInput,
    ): Promise<TelegramState> =>
      ipcRenderer.invoke("telegram.submitPassword", input),
    logout: (): Promise<TelegramState> => ipcRenderer.invoke("telegram.logout"),
    reset: (): Promise<TelegramState> => ipcRenderer.invoke("telegram.reset"),
    syncOwnedPacks: (): Promise<void> =>
      ipcRenderer.invoke("telegram.syncOwnedPacks"),
    getPacksWithPendingEdits: (): Promise<{ packId: string; name: string }[]> =>
      ipcRenderer.invoke("telegram.getPacksWithPendingEdits"),
    downloadPackMedia: (input: { packId: string }): Promise<void> =>
      ipcRenderer.invoke("telegram.downloadPackMedia", input),
    unlockUnsentDraft: (input) =>
      ipcRenderer.invoke("telegram.unlockUnsentDraft", input),
    publishLocalPack: (input: PublishLocalPackInput): Promise<void> =>
      ipcRenderer.invoke("telegram.publishLocalPack", input),
    review: (input) => ipcRenderer.invoke("telegram.review", input),
    resolveReview: (input) =>
      ipcRenderer.invoke("telegram.resolveReview", input),
    updateTelegramPack: (input: UpdateTelegramPackInput): Promise<void> =>
      ipcRenderer.invoke("telegram.updateTelegramPack", input),
    subscribe: (listener: (event: TelegramEvent) => void) => {
      const wrapped = (_event: unknown, payload: TelegramEvent) => {
        listener(payload);
      };

      ipcRenderer.on("telegram.event", wrapped);
      return () => {
        ipcRenderer.off("telegram.event", wrapped);
      };
    },
  },
  packs: {
    list: (): Promise<StickerPack[]> => ipcRenderer.invoke("packs.list"),
    create: (input: { name: string }): Promise<StickerPack> =>
      ipcRenderer.invoke("packs.create", input),
    createFromFiles: () => ipcRenderer.invoke("packs.createFromFiles"),
    createFromDirectory: (): Promise<StickerPackDetails | null> =>
      ipcRenderer.invoke("packs.createFromDirectory"),
    rename: (input: { packId: string; name: string }): Promise<StickerPack> =>
      ipcRenderer.invoke("packs.rename", input),
    delete: (input: { packId: string }): Promise<void> =>
      ipcRenderer.invoke("packs.delete", input),
    get: (packId, stickerIds) =>
      ipcRenderer.invoke(
        "packs.get",
        stickerIds === undefined ? { packId } : { packId, stickerIds },
      ),
    undo: (input) => ipcRenderer.invoke("packs.undo", input),
    redo: (input) => ipcRenderer.invoke("packs.redo", input),
    setTelegramTitle: (input) =>
      ipcRenderer.invoke("packs.setTelegramTitle", input),
    setTelegramShortName: (
      input: SetPackTelegramShortNameInput,
    ): Promise<StickerPack> =>
      ipcRenderer.invoke("packs.setTelegramShortName", input),
    setIcon: (input: {
      packId: string;
      stickerId: string | null;
    }): Promise<StickerPack> => ipcRenderer.invoke("packs.setIcon", input),
    chooseIcon: (input: {
      packId: string;
    }): Promise<StickerPackDetails | null> =>
      ipcRenderer.invoke("packs.chooseIcon", input),
  },
  stickers: {
    importFiles: (input: {
      packId: string;
      filePaths?: string[];
    }): Promise<ImportResult> =>
      ipcRenderer.invoke("stickers.importFiles", input),
    importDirectory: (input: {
      packId: string;
      directoryPath?: string;
    }): Promise<ImportResult> =>
      ipcRenderer.invoke("stickers.importDirectory", input),
    setEmojis: (input: SetStickerEmojisInput): Promise<StickerPackDetails> =>
      ipcRenderer.invoke("stickers.setEmojis", input),
    personalize: (input, scope) => ipcRenderer.invoke("stickers.personalize", input, scope),
    suggestEmoji: (input) => ipcRenderer.invoke("stickers.suggestEmoji", input),
    autoFill: (input) => ipcRenderer.invoke("stickers.autoFill", input),
    cancelAutoFill: (jobId) => ipcRenderer.invoke("stickers.cancelAutoFill", jobId),
    onAutoFillProgress: (listener) => {
      const wrapped = (_event: unknown, jobId: string, completed: number) => listener(jobId, completed);
      ipcRenderer.on("stickers.autoFillProgress", wrapped);
      return () => { ipcRenderer.off("stickers.autoFillProgress", wrapped); };
    },
    fillEmptyEmojis: (input) =>
      ipcRenderer.invoke("stickers.fillEmptyEmojis", input),
    undoEmojiFill: (input) =>
      ipcRenderer.invoke("stickers.undoEmojiFill", input),
    setEmojisMany: (
      input: SetManyStickerEmojisInput,
    ): Promise<StickerPackDetails> =>
      ipcRenderer.invoke("stickers.setEmojisMany", input),
    reorder: (input: ReorderStickerInput): Promise<StickerPackDetails> =>
      ipcRenderer.invoke("stickers.reorder", input),
    rename: (input: RenameStickerInput): Promise<StickerPackDetails> =>
      ipcRenderer.invoke("stickers.rename", input),
    renameMany: (input: RenameManyStickersInput): Promise<StickerPackDetails> =>
      ipcRenderer.invoke("stickers.renameMany", input),
    move: (input: MoveStickerInput): Promise<StickerPackDetails> =>
      ipcRenderer.invoke("stickers.move", input),
    delete: (input: DeleteStickerInput): Promise<StickerPackDetails> =>
      ipcRenderer.invoke("stickers.delete", input),
    deleteMany: (input: DeleteManyStickersInput): Promise<StickerPackDetails> =>
      ipcRenderer.invoke("stickers.deleteMany", input),
    revealInFolder: (input: { packId: string; relativePath?: string }) =>
      ipcRenderer.invoke("stickers.revealInFolder", input),
    exportFolder: (input) => ipcRenderer.invoke("stickers.exportFolder", input),
  },
  conversion: {
    convert: (input: ConvertInput) =>
      ipcRenderer.invoke("conversion.convert", input),
    convertSelected: (input) =>
      ipcRenderer.invoke("conversion.convertSelected", input),
    subscribe: (listener: (event: ConversionJobEvent) => void) => {
      const wrapped = (_event: unknown, payload: ConversionJobEvent) => {
        listener(payload);
      };

      ipcRenderer.on("conversion.event", wrapped);
      return () => {
        ipcRenderer.off("conversion.event", wrapped);
      };
    },
  },
};

contextBridge.exposeInMainWorld("stickerSmith", stickerSmith);

declare global {
  interface Window {
    stickerSmith: StickerSmithApi;
  }
}
