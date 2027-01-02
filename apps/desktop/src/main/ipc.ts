import { app, BrowserWindow, dialog, ipcMain } from "electron";
import type { IpcMainInvokeEvent, OpenDialogOptions } from "electron";
import path from "node:path";

import {
  autoFillIdSchema,
  autoFillSchema,
  shareSchema,
  sampleImportSchema,
  connectionSchema,
  planSchema,
  approvalSchema,
  applySelectionSchema,
  convertSchema,
  packRevisionSchema,
  telegramTitleSchema,
  resolveReviewSchema,
  createPackSchema,
  deleteStickerSchema,
  deleteManyStickersSchema,
  deletePackSchema,
  downloadTelegramPackMediaSchema,
  exportStickerFolderSchema,
  fillEmptyEmojisSchema,
  getPackSchema,
  supportedMediaKinds,
  importDirectorySchema,
  importFilesSchema,
  listStickersSchema,
  moveStickerSchema,
  personalizeSchema,
  publishLocalPackSchema,
  renameStickerSchema,
  renameManyStickersSchema,
  revealStickerSchema,
  setStickerEmojisSchema,
  setPackTelegramShortNameSchema,
  submitTelegramCodeSchema,
  submitTelegramPasswordSchema,
  setTelegramPhoneNumberSchema,
  setTelegramTdlibParametersSchema,
  setPackIconSchema,
  updateTelegramPackSchema,
} from "@sticker-smith/shared";
import { sampleImport } from "./mcp/sampleImport";
import { createReviewHost } from "./mcp/host";
import { draftCommands } from "./draftCommands";
import { mainProcessDialogStrings } from "./config/windowConfig";
import { createBroadcastEmitter } from "./ipc/eventBus";
import { ConverterService } from "./services/converter/service";
import { LibraryService } from "./services/library/service";
import { createPersonalizer } from "./services/personalize";
import { autoFill, suggestEmoji } from "./services/autoFill";
import { SettingsService } from "./services/settingsService";
import { ShellService } from "./services/shellService";
import { TelegramSecretsService } from "./services/telegram/secrets/service";
import { TelegramService } from "./services/telegram/service";

const useMockKeychain =
  process.platform === "darwin" && app.commandLine.hasSwitch("use-mock-keychain");
const settingsService = new SettingsService();
const libraryService = new LibraryService(settingsService);
const drafts = draftCommands(libraryService);
const shellService = new ShellService(libraryService);
const converterService = new ConverterService(libraryService);
const telegramService = new TelegramService(settingsService, libraryService, {
  // Never touch real Telegram credentials or encrypt them with a mock key.
  secretsService: useMockKeychain
    ? new TelegramSecretsService(settingsService, {
        keytar: null,
        safeStorage: null,
      })
    : undefined,
});

const emitConversionEvent = createBroadcastEmitter("conversion.event");
const emitTelegramEvent = createBroadcastEmitter("telegram.event");

function safeHandle<TArgs extends unknown[], TResult>(
  channel: string,
  handler: (
    event: IpcMainInvokeEvent,
    ...args: TArgs
  ) => TResult | Promise<TResult>,
) {
  ipcMain.handle(channel, async (event, ...args: TArgs) => {
    try {
      return await handler(event, ...args);
    } catch (error) {
      console.error(`[ipc] ${channel}:`, error);
      if (
        [
          "stickers.exportFolder",
          "conversion.convert",
          "conversion.convertSelected",
          "packs.createFromFiles",
          "packs.createFromDirectory",
          "packs.chooseIcon",
        ].includes(channel)
      ) {
        void dialog.showMessageBox({
          type: "error",
          message: "Media operation failed",
          detail: error instanceof Error ? error.message : String(error),
        });
      }
      throw error;
    }
  });
}

function reportSkipped(skipped: string[]) {
  if (!skipped.length) return;
  void dialog.showMessageBox({
    type: "info",
    message: `Skipped ${skipped.length} unsupported files`,
    detail: skipped.map((file) => path.basename(file)).join("\n"),
  });
}

async function createFromMedia(folder: boolean) {
  const { filePaths } = await dialog.showOpenDialog(
    folder
      ? { properties: ["openDirectory"] }
      : {
          properties: ["openFile", "multiSelections"],
          filters: [
            { name: "Stickers", extensions: [...supportedMediaKinds, "tif"] },
          ],
        },
  );
  const first = filePaths[0];
  if (!first) return null;
  const pack = await libraryService.createPack({
    name:
      (folder ? path.basename(first) : path.parse(first).name) ||
      "Untitled pack",
  });
  const { imported, skipped } = folder
    ? await libraryService.importDirectory(pack.id, first)
    : await libraryService.importFiles(pack.id, filePaths);
  reportSkipped(skipped);
  if (imported.length)
    return converterService.convert({
      packId: pack.id,
      stickerIds: imported.map((item) => item.id),
    });
  return libraryService.getPack(pack.id);
}

async function choosePackIcon(input: unknown) {
  const payload = listStickersSchema.parse(input);
  const selected = await dialog.showOpenDialog({
    properties: ["openFile"],
  });
  const filePath = selected.filePaths[0];
  if (!filePath) {
    return null;
  }

  const imported = await libraryService.importFiles(
    payload.packId,
    [filePath],
    true,
  );
  const asset = imported.imported[0];
  if (!asset) {
    throw new Error("Selected file could not be imported as an icon.");
  }

  return converterService.convert({
    packId: payload.packId,
    stickerIds: [asset.id],
  });
}

async function importStickerFiles(input: unknown) {
  const payload = importFilesSchema.parse(input);
  const filePaths =
    payload.filePaths ??
    (
      await dialog.showOpenDialog({
        properties: ["openFile", "multiSelections"],
      })
    ).filePaths;

  if (payload.filePaths === undefined && filePaths.length === 0)
    return { imported: [], skipped: [] };
  const result = await drafts.importFiles({
    packId: payload.packId,
    filePaths,
  });
  reportSkipped(result.skipped);
  return result;
}

async function importStickerDirectory(input: unknown) {
  const payload = importDirectorySchema.parse(input);
  const directoryPath =
    payload.directoryPath ??
    (
      await dialog.showOpenDialog({
        properties: ["openDirectory"],
      })
    ).filePaths[0];

  if (!directoryPath) return { imported: [], skipped: [] };
  const result = await libraryService.importDirectory(
    payload.packId,
    directoryPath,
  );
  reportSkipped(result.skipped);
  return result;
}

async function exportStickerFolder(event: IpcMainInvokeEvent, input: unknown) {
  const payload = exportStickerFolderSchema.parse(input);
  const ownerWindow = BrowserWindow.fromWebContents(event.sender) ?? undefined;
  const dialogOptions: OpenDialogOptions = {
    title: mainProcessDialogStrings.exportDialogTitle,
    buttonLabel: mainProcessDialogStrings.exportFolderButtonLabel,
    properties: ["openDirectory"],
  };
  const destinationRoot = (
    ownerWindow
      ? await dialog.showOpenDialog(ownerWindow, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions)
  ).filePaths[0];

  if (!destinationRoot) {
    return null;
  }

  return shellService.exportStickerFolder({
    packId: payload.packId,
    ...(payload.profile && { profile: payload.profile }),
    destinationRoot,
  });
}

function registerTelegramIpc(session: ReturnType<typeof createReviewHost>) {
  function manual<T extends { packId: string }>(input: T) {
    if (session.shared(input.packId))
      throw Error("This draft is shared. Review the release in Agent access.");
    return input;
  }
  safeHandle("telegram.getState", async () => telegramService.getState());
  safeHandle("telegram.submitTdlibParameters", async (_event, input: unknown) =>
    telegramService.submitTdlibParameters(
      setTelegramTdlibParametersSchema.parse(input),
    ),
  );
  safeHandle("telegram.submitPhoneNumber", async (_event, input: unknown) =>
    telegramService.submitPhoneNumber(
      setTelegramPhoneNumberSchema.parse(input),
    ),
  );
  safeHandle("telegram.submitCode", async (_event, input: unknown) =>
    telegramService.submitCode(submitTelegramCodeSchema.parse(input)),
  );
  safeHandle("telegram.submitPassword", async (_event, input: unknown) =>
    telegramService.submitPassword(submitTelegramPasswordSchema.parse(input)),
  );
  safeHandle("telegram.logout", async () => {
    session.revokeAll();
    return telegramService.logout();
  });
  safeHandle("telegram.reset", async () => {
    session.revokeAll();
    return telegramService.reset();
  });
  safeHandle("telegram.syncOwnedPacks", async () =>
    telegramService.syncOwnedPacks(),
  );
  safeHandle("telegram.getPacksWithPendingEdits", async () =>
    telegramService.getPacksWithPendingEdits(),
  );
  safeHandle("telegram.downloadPackMedia", async (_event, input: unknown) =>
    telegramService.downloadPackMedia(
      downloadTelegramPackMediaSchema.parse(input),
    ),
  );
  safeHandle("telegram.unlockUnsentDraft", (_event, input: unknown) =>
    telegramService.unlockUnsentDraft(packRevisionSchema.parse(input)),
  );
  safeHandle("telegram.publishLocalPack", async (_event, input: unknown) =>
    telegramService.publishLocalPack(
      manual(publishLocalPackSchema.parse(input)),
    ),
  );
  safeHandle("telegram.review", (_event, input: unknown) =>
    telegramService.review(listStickersSchema.parse(input).packId),
  );
  safeHandle("telegram.resolveReview", (_event, input: unknown) =>
    telegramService.resolveReview(resolveReviewSchema.parse(input)),
  );
  safeHandle("telegram.updateTelegramPack", async (_event, input: unknown) =>
    telegramService.updateTelegramPack(
      manual(updateTelegramPackSchema.parse(input)),
    ),
  );
}

function registerPackIpc() {
  const reported = new Set<string>();
  safeHandle("packs.list", async () => {
    const packs = await libraryService.listPacks();
    const folders = libraryService
      .recoveryFolders()
      .filter((folder) => !reported.has(folder));
    if (folders.length) {
      folders.forEach((folder) => reported.add(folder));
      void dialog.showMessageBox({
        type: "warning",
        message: "Some packs could not be opened",
        detail: `The original files are intact. Check pack.json and its backup or open these folders with a compatible version.\n\n${folders.join("\n")}`,
      });
    }
    return packs;
  });
  safeHandle("packs.get", (_event, input: unknown) => {
    const { packId, stickerIds } = getPackSchema.parse(input);
    return libraryService.getPack(packId, stickerIds && new Set(stickerIds));
  });
  safeHandle("packs.create", async (_event, input: unknown) =>
    libraryService.createPack(createPackSchema.parse(input)),
  );
  safeHandle("packs.createFromFiles", () => createFromMedia(false));
  safeHandle("packs.createFromDirectory", () => createFromMedia(true));
  safeHandle("packs.rename", async (_event, input: unknown) =>
    drafts.rename(input),
  );
  safeHandle("packs.delete", async (_event, input: unknown) =>
    libraryService.deletePack(deletePackSchema.parse(input)),
  );
  safeHandle("packs.redo", (_event, input: unknown) =>
    libraryService.redo(packRevisionSchema.parse(input)),
  );
  safeHandle("packs.undo", (_event, input: unknown) =>
    libraryService.undo(packRevisionSchema.parse(input)),
  );
  safeHandle("packs.setTelegramTitle", (_event, input: unknown) =>
    libraryService.setTelegramTitle(telegramTitleSchema.parse(input)),
  );
  safeHandle("packs.setTelegramShortName", async (_event, input: unknown) =>
    libraryService.setPackTelegramShortName(
      setPackTelegramShortNameSchema.parse(input),
    ),
  );
  safeHandle("packs.setIcon", async (_event, input: unknown) =>
    libraryService.setPackIcon(setPackIconSchema.parse(input)),
  );
  safeHandle("packs.chooseIcon", async (_event, input: unknown) =>
    choosePackIcon(input),
  );
}

function registerStickerIpc() {
  const createJobs = () => new WeakMap<IpcMainInvokeEvent["sender"], { jobId: string; controller: AbortController }>();
  const manualJobs = createJobs();
  const importJobs = createJobs();
  safeHandle("stickers.cancelAutoFill", ({ sender }, id: unknown) => {
    const jobId = autoFillIdSchema.parse(id);
    for (const jobs of [manualJobs, importJobs]) {
      const job = jobs.get(sender);
      if (job?.jobId === jobId) job.controller.abort();
    }
  });
  const run = (operation: typeof autoFill) => async ({ sender }: IpcMainInvokeEvent, input: unknown) => {
    const request = autoFillSchema.parse(input);
    const fills = operation === autoFill ? manualJobs : importJobs;
    const current = fills.get(sender);
    if (current && !current.controller.signal.aborted)
      throw Error("An emoji fill is already running.");
    const { jobId } = request;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    fills.set(sender, { jobId, controller });
    sender.once("destroyed", cancel);
    sender.once("did-start-loading", cancel);
    sender.once("render-process-gone", cancel);
    try {
      return await operation(libraryService, request, controller.signal, (completed) => {
        if (!controller.signal.aborted) sender.send("stickers.autoFillProgress", jobId, completed);
      });
    } catch (error) {
      if (controller.signal.aborted) return null;
      throw error;
    } finally {
      if (fills.get(sender)?.controller === controller) fills.delete(sender);
      sender.off("destroyed", cancel);
      sender.off("did-start-loading", cancel);
      sender.off("render-process-gone", cancel);
    }
  };
  safeHandle("stickers.autoFill", run(autoFill));
  safeHandle("stickers.suggestEmoji", run(suggestEmoji));
  const personalize = createPersonalizer(libraryService);
  const personalizeImport = createPersonalizer(libraryService);
  safeHandle("stickers.personalize", (_event, input: unknown, scope: unknown) => {
    const predict = scope === "import" ? personalizeImport : personalize;
    return predict(personalizeSchema.nullable().parse(input));
  });
  safeHandle("stickers.importFiles", async (_event, input: unknown) =>
    importStickerFiles(input),
  );
  safeHandle("stickers.importDirectory", async (_event, input: unknown) =>
    importStickerDirectory(input),
  );
  safeHandle("stickers.rename", async (_event, input: unknown) =>
    libraryService.renameSticker(renameStickerSchema.parse(input)),
  );
  safeHandle("stickers.renameMany", async (_event, input: unknown) =>
    libraryService.renameManyStickers(renameManyStickersSchema.parse(input)),
  );
  safeHandle("stickers.setEmojis", async (_event, input: unknown) =>
    libraryService.setStickerEmojis(setStickerEmojisSchema.parse(input)),
  );
  safeHandle("stickers.fillEmptyEmojis", async (_event, input: unknown) =>
    libraryService.fillEmptyEmojis(fillEmptyEmojisSchema.parse(input)),
  );
  safeHandle("stickers.undoEmojiFill", async (_event, input: unknown) =>
    libraryService.undoEmojiFill(fillEmptyEmojisSchema.parse(input)),
  );
  safeHandle("stickers.setEmojisMany", async (_event, input: unknown) =>
    drafts.setEmojis(input),
  );
  safeHandle("stickers.reorder", async (_event, input: unknown) =>
    drafts.reorder(input),
  );
  safeHandle("stickers.move", async (_event, input: unknown) =>
    libraryService.moveSticker(moveStickerSchema.parse(input)),
  );
  safeHandle("stickers.delete", async (_event, input: unknown) =>
    libraryService.deleteSticker(deleteStickerSchema.parse(input)),
  );
  safeHandle("stickers.deleteMany", async (_event, input: unknown) =>
    libraryService.deleteManyStickers(deleteManyStickersSchema.parse(input)),
  );
  safeHandle("stickers.revealInFolder", async (_event, input: unknown) =>
    shellService.revealSticker(revealStickerSchema.parse(input)),
  );
  safeHandle("stickers.exportFolder", exportStickerFolder);
}

function registerReview(onAgentConnection?: (connected: boolean) => void) {
  const host = createReviewHost(
    libraryService,
    telegramService,
    converterService,
    async (name) => {
      const selected = await dialog.showOpenDialog({
        title: "Agent import",
        message: `Choose files to add to “${name}”. The agent receives sticker IDs.`,
        buttonLabel: "Add to draft",
        properties: ["openFile", "multiSelections"],
      });
      return selected.filePaths;
    },
    createBroadcastEmitter("review.changed"),
    onAgentConnection,
  );
  safeHandle("review.launchConfig", () => ({
    command: app.isPackaged && process.platform === "linux" && process.env.APPIMAGE
      ? process.env.APPIMAGE
      : process.execPath,
    args: app.isPackaged ? ["--mcp"] : [app.getAppPath(), "--mcp"],
  }));
  safeHandle("review.state", () => host.state());
  const sampling = new WeakMap<IpcMainInvokeEvent["sender"], AbortController>();
  safeHandle("review.sampleImport", async ({ sender }, input: unknown) => {
    sampling.get(sender)?.abort();
    if (input === null) return [];
    const request = sampleImportSchema.parse(input);
    const { sampler } = host.active(request.connectionId);
    if (!sampler) throw Error("This client does not support sampling.");
    const job = new AbortController();
    const cancel = () => job.abort();
    sampling.set(sender, job);
    sender.once("destroyed", cancel);
    sender.once("did-start-loading", cancel);
    sender.once("render-process-gone", cancel);
    try {
      const results = await sampleImport(libraryService, sampler, request, job.signal);
      host.active(request.connectionId);
      return results;
    } catch {
      if (job.signal.aborted) return [];
      throw Error("Could not get emoji from the connected client.");
    } finally {
      if (sampling.get(sender) === job) sampling.delete(sender);
      sender.off("destroyed", cancel);
      sender.off("did-start-loading", cancel);
      sender.off("render-process-gone", cancel);
    }
  });
  safeHandle("review.disconnect", (_event, input: unknown) => {
    const { connectionId } = connectionSchema.parse(input);
    const connection = host.active(connectionId);
    if (connection.attached) connection.close();
  });
  const reviewWindows = new WeakSet<IpcMainInvokeEvent["sender"]>();
  safeHandle("review.setAccess", ({ sender }, input: unknown) => {
    const { connectionId, ...grant } = shareSchema.parse(input);
    const { session } = host.active(connectionId);
    // A reload or renderer crash can bypass the dialog's unmount cleanup.
    if (grant.access === "selected" && !reviewWindows.has(sender)) {
      reviewWindows.add(sender);
      sender.on("did-start-loading", host.revokeSelections);
      sender.on("render-process-gone", host.revokeSelections);
      sender.once("destroyed", host.revokeSelections);
    }
    session.setAccess(grant);
  });
  safeHandle("review.applySelection", (_event, input: unknown) => {
    const { connectionId, packId, revision } = applySelectionSchema.parse(input);
    return host.active(connectionId).session.applySelection(packId, revision);
  });
  safeHandle("review.inspect", (_event, input: unknown) =>
    host.active().session.inspect(planSchema.parse(input).planId),
  );
  safeHandle("review.decline", (_event, input: unknown) =>
    host.active().session.decline(planSchema.parse(input).planId),
  );
  safeHandle("review.approve", (_event, input: unknown) => {
    const { planId, reviewId } = approvalSchema.parse(input);
    return host.active().session.approve(planId, reviewId);
  });
  return host;
}

export function registerIpc(onAgentConnection?: (connected: boolean) => void) {
  converterService.setEventSink(emitConversionEvent);
  telegramService.subscribe(emitTelegramEvent);
  const host = registerReview(onAgentConnection);
  safeHandle("settings.getConfig", async () => settingsService.getConfig());
  registerTelegramIpc(host);
  registerPackIpc();
  registerStickerIpc();
  safeHandle("conversion.convert", async (_event, input: unknown) =>
    converterService.convert(convertSchema.parse(input)),
  );
  safeHandle("conversion.convertSelected", async (_event, input: unknown) => {
    const { stickers } = await converterService.convert(
      convertSchema.parse(input),
      { returnSelectedOnly: true },
    );
    return stickers.map(({ id, trim }) => ({ id, trim }));
  });
  return host;
}
