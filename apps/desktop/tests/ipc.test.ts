import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => {
  const registeredHandlers = new Map<string, (...args: unknown[]) => unknown>();
  const handleMock = vi.fn(
    (channel: string, handler: (...args: unknown[]) => unknown) => {
      registeredHandlers.set(channel, handler);
    },
  );
  const sendPrimary = vi.fn();
  const sendSecondary = vi.fn();
  const getAllWindowsMock = vi.fn(() => [
    { webContents: { send: sendPrimary } },
    { webContents: { send: sendSecondary } },
  ]);
  const fromWebContentsMock = vi.fn(() => undefined);
  const showOpenDialogMock = vi.fn(async () => ({
    filePaths: Array<string>(),
  }));

  const settingsService = {
    getConfig: vi.fn(async () => ({ libraryRoot: "/tmp/library" })),
  };
  const libraryService = {
    listPacks: vi.fn(async () => []),
    getPack: vi.fn(),
    createPack: vi.fn(),
    importDirectory: vi.fn(),
    renamePack: vi.fn(),
    deletePack: vi.fn(),
    setPackTelegramShortName: vi.fn(),
    setPackIcon: vi.fn(),
    importFiles: vi.fn(),
    renameAsset: vi.fn(),
    renameManyAssets: vi.fn(),
    setAssetEmojis: vi.fn(),
    setManyAssetEmojis: vi.fn(),
    reorderAsset: vi.fn(),
    moveAsset: vi.fn(),
    deleteAsset: vi.fn(),
    deleteManyAssets: vi.fn(),
    listOutputs: vi.fn(),
  };
  const shellService = {
    revealOutput: vi.fn(),
    exportOutputFolder: vi.fn(),
  };
  const converterService = {
    setEventSink: vi.fn(),
    convert: vi.fn(),
  };
  const telegramService = {
    subscribe: vi.fn(),
    getState: vi.fn(),
    submitTdlibParameters: vi.fn(),
    submitPhoneNumber: vi.fn(),
    submitCode: vi.fn(),
    submitPassword: vi.fn(),
    logout: vi.fn(),
    reset: vi.fn(),
    syncOwnedPacks: vi.fn(),
    downloadPackMedia: vi.fn(),
    publishLocalPack: vi.fn(),
    updateTelegramPack: vi.fn(),
  };

  return {
    registeredHandlers,
    handleMock,
    sendPrimary,
    sendSecondary,
    getAllWindowsMock,
    fromWebContentsMock,
    showOpenDialogMock,
    settingsService,
    libraryService,
    shellService,
    converterService,
    telegramService,
  };
});

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    getAppPath: () => "/test/desktop",
    commandLine: { hasSwitch: () => false },
  },
  BrowserWindow: {
    getAllWindows: hoisted.getAllWindowsMock,
    fromWebContents: hoisted.fromWebContentsMock,
  },
  dialog: {
    showOpenDialog: hoisted.showOpenDialogMock,
  },
  ipcMain: {
    handle: hoisted.handleMock,
  },
}));

vi.mock("../src/main/services/settingsService", () => ({
  SettingsService: vi.fn().mockImplementation(() => hoisted.settingsService),
}));

vi.mock("../src/main/services/library/service", () => ({
  LibraryService: vi.fn().mockImplementation(() => hoisted.libraryService),
}));

vi.mock("../src/main/services/shellService", () => ({
  ShellService: vi.fn().mockImplementation(() => hoisted.shellService),
}));

vi.mock("../src/main/services/converter/service", () => ({
  ConverterService: vi.fn().mockImplementation(() => hoisted.converterService),
}));

vi.mock("../src/main/services/telegram/service", () => ({
  TelegramService: vi.fn().mockImplementation(() => hoisted.telegramService),
}));

import { createBroadcastEmitter } from "../src/main/ipc/eventBus";
import { registerIpc } from "../src/main/ipc";

describe("ipc", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.registeredHandlers.clear();
    hoisted.settingsService.getConfig.mockResolvedValue({
      libraryRoot: "/tmp/library",
    });
  });

  it("keeps review inactive until an MCP client connects", async () => {
    const host = registerIpc();
    await expect(
      hoisted.registeredHandlers.get("review.state")?.({}),
    ).resolves.toBeNull();
    await expect(
      hoisted.registeredHandlers.get("review.launchConfig")?.({}),
    ).resolves.toEqual({command: process.execPath, args: ["/test/desktop", "--mcp"]});
    expect(() => host.active()).toThrow(/connection changed/);
  });

  it("converts every imported folder item before returning the new pack", async () => {
    registerIpc();
    hoisted.showOpenDialogMock.mockResolvedValueOnce({
      filePaths: ["/tmp/media"],
    });
    hoisted.libraryService.createPack.mockResolvedValueOnce({ id: "new" });
    hoisted.libraryService.importDirectory.mockResolvedValueOnce({
      imported: [{ id: "png" }, { id: "mp4" }],
      skipped: [],
    });
    hoisted.converterService.convert.mockResolvedValueOnce({ converted: true });
    await expect(
      hoisted.registeredHandlers.get("packs.createFromDirectory")?.({}),
    ).resolves.toEqual({ converted: true });
    expect(hoisted.converterService.convert).toHaveBeenCalledWith({
      packId: "new",
      stickerIds: ["png", "mp4"],
    });
  });

  it("starts a single project from selected files and does nothing on cancel", async () => {
    registerIpc();
    const create = hoisted.registeredHandlers.get("packs.createFromFiles");
    await expect(create?.({})).resolves.toBeNull();
    expect(hoisted.libraryService.createPack).not.toHaveBeenCalled();
    const filePaths = ["/tmp/Night sky.png", "/tmp/moon.mp4"];
    hoisted.showOpenDialogMock.mockResolvedValueOnce({ filePaths });
    hoisted.libraryService.createPack.mockResolvedValueOnce({ id: "draft" });
    hoisted.libraryService.importFiles.mockResolvedValueOnce({
      imported: [{ id: "sky" }, { id: "moon" }],
      skipped: [],
    });
    await create?.({});
    expect(hoisted.libraryService.createPack).toHaveBeenCalledWith({
      name: "Night sky",
    });
    expect(hoisted.libraryService.importFiles).toHaveBeenCalledWith(
      "draft",
      filePaths,
    );
    expect(hoisted.converterService.convert).toHaveBeenCalledWith({
      packId: "draft",
      stickerIds: ["sky", "moon"],
    });
  });
  it("broadcasts events to every open window", () => {
    const payload = { type: "job_started", jobId: "job-1" };

    createBroadcastEmitter("conversion.event")(payload);

    expect(hoisted.sendPrimary).toHaveBeenCalledWith(
      "conversion.event",
      payload,
    );
    expect(hoisted.sendSecondary).toHaveBeenCalledWith(
      "conversion.event",
      payload,
    );
  });

  it("wraps ipc handlers with logging and rethrow semantics", async () => {
    const error = new Error("settings exploded");
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    hoisted.settingsService.getConfig.mockRejectedValue(error);

    registerIpc();

    expect(hoisted.converterService.setEventSink).toHaveBeenCalledTimes(1);
    expect(hoisted.telegramService.subscribe).toHaveBeenCalledTimes(1);

    const handler = hoisted.registeredHandlers.get("settings.getConfig");
    expect(handler).toBeTypeOf("function");

    await expect(handler?.({ sender: {} } as never)).rejects.toBe(error);
    expect(hoisted.settingsService.getConfig).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith(
      "[ipc] settings.getConfig:",
      error,
    );
  });
});
