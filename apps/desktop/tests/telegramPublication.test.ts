// @vitest-environment node
import path from "node:path";
import { expect, it, vi } from "vitest";
import { createTestLibrary, tags, mediaTest } from "./testLibrary";
import type { SettingsService } from "../src/main/services/settingsService";
import { LibraryService } from "../src/main/services/library/service";
import { ConverterService } from "../src/main/services/converter/service";
import { TelegramMirrorService } from "../src/main/services/telegram/mirror/service";
import { mapStickerSet } from "../src/main/services/telegram/tdlib/stickerMapping";
import { TelegramTdlibStickerService } from "../src/main/services/telegram/tdlib/stickers";
import { TelegramTdlibService } from "../src/main/services/telegram/tdlib/service";
import {
  TelegramAuthService,
  createDefaultState,
} from "../src/main/services/telegram/auth/service";
import { TelegramSyncService } from "../src/main/services/telegram/sync/service";
import { TelegramSecretsService } from "../src/main/services/telegram/secrets/service";
import { publishLocalPack } from "../src/main/services/telegram/pack/publisher";
import { updateTelegramPack } from "../src/main/services/telegram/pack/updater";
import { assertRemoteBaseline } from "../src/main/services/telegram/pack/updateStickers";
import { getStickerStatus } from "../src/renderer/components/stickerList/stickerStatus";

function remoteSet(ids = ["1", "2"]) {
  return mapStickerSet({
    id: "91",
    name: "sample_pack",
    title: "Sample",
    emojis: ids.map(() => ({ emojis: tags })),
    stickers: ids.map((id) => ({
      emoji: "🙂",
      format: { _: "stickerFormatWebm" },
      sticker: { remote: { unique_id: id, id: `remote-${id}` } },
    })),
  });
}
function fakeSession(settings: SettingsService, library: LibraryService) {
  const client = new TelegramTdlibService();
  const emit = vi.fn();
  const auth = new TelegramAuthService(settings, library, {
    emit,
    tdlibService: client,
    secretsService: new TelegramSecretsService(settings),
  });
  vi.spyOn(auth, "requireConnectedState").mockResolvedValue({
    ...createDefaultState(),
    sessionUser: { id: 42, username: null, displayName: "Fixture" },
  });
  const mirrorService = new TelegramMirrorService(library);
  const options = { auth, emit, libraryService: library, mirrorService };
  const syncService = new TelegramSyncService(options);
  const mutations = { ...options, syncService };
  return { syncService, mutations, client, emit, mirrorService };
}

it("keeps drafts on sync, partial inventory, error, restart, and account switch", async () => {
  const { settings, library } = await createTestLibrary();
  const { mirrorService, syncService, client } = fakeSession(settings, library);
  const remote = remoteSet();
  const { record } = await mirrorService.upsertStickerSet({
    stickerSet: remote,
    thumbnailPath: null,
  });
  const packId = record.id;
  const first = (await library.getPack(packId)).stickers[0]!;
  expect(first.emojiList).toEqual(tags);
  expect(getStickerStatus(first)).toBe("draft");
  await library.setStickerEmojis({
    packId,
    stickerId: first.id,
    emojis: ["🎉"],
  });
  await library.deleteSticker({ packId, stickerId: record.stickers[1]!.id });
  await mirrorService.markPackSyncState(packId, "error", "Test");
  vi.spyOn(client, "getOwnedStickerSets")
    .mockResolvedValueOnce([])
    .mockResolvedValue([remote]);
  await syncService.syncOwnedPacks();
  await syncService.syncOwnedPacks();
  await expect(
    mirrorService.upsertStickerSet({
      stickerSet: remote,
      thumbnailPath: null,
      expectedRevision: record.updatedAt,
    }),
  ).rejects.toThrow(/changed/);
  await library.archiveTelegramPacks(42);
  const reopened = new LibraryService(settings);
  await reopened.restoreTelegramDrafts(43);
  expect(await reopened.listPacks()).toEqual([]);
  await reopened.restoreTelegramDrafts(42);
  const details = await reopened.getPack(packId);
  expect(details.stickers).toMatchObject([{ emojiList: ["🎉"] }]);
  expect(details.pack.telegram?.pendingRemovals).toMatchObject([
    { stickerId: "2" },
  ]);
  expect(() => assertRemoteBaseline(details, remote)).not.toThrow();
  expect(() =>
    assertRemoteBaseline(details, remoteSet(["1", "2", "3"])),
  ).toThrow(/changed/);
  expect(() => assertRemoteBaseline(details, remoteSet(["2"]))).toThrow(
    /changed/,
  );
  remote.stickers[1]!.fileUniqueId = "different";
  expect(() => assertRemoteBaseline(details, remote)).toThrow(/changed/);
});

mediaTest(
  "resumes an interrupted cover after restart without re-creating a published set",
  async () => {
    const { settings, library, generate } = await createTestLibrary();
    const pack = await library.createPack({ name: "Sample" });
    const packId = pack.id;
    const src = generate("ready.webm", "-t", "0.2", "-c:v", "libvpx-vp9");
    const icon = generate(
      "icon.webm",
      "-t",
      "0.2",
      "-vf",
      "scale=100:100",
      "-c:v",
      "libvpx-vp9",
    );
    const { imported } = await library.importFiles(packId, [src, src, icon]);
    const stickerIds = imported.map((s) => s.id);
    await library.setPackIcon({ packId, stickerId: stickerIds[2]! });
    await new ConverterService(library).convert({ packId, stickerIds });
    const { client, mutations, emit } = fakeSession(settings, library);
    const check = vi.spyOn(client, "checkStickerSetName").mockResolvedValue();
    const create = vi
      .spyOn(client, "createNewStickerSet")
      .mockResolvedValue("91");
    const cover = vi
      .spyOn(client, "setStickerSetThumbnail")
      .mockRejectedValueOnce(Error("lost connection"));
    vi.spyOn(client, "getStickerSet").mockResolvedValue(remoteSet());
    const input = { packId, title: "Sample", shortName: "sample_pack" };
    await expect(publishLocalPack(mutations, input)).rejects.toThrow(/emoji/);
    expect(check).not.toHaveBeenCalled();
    await library.setManyStickerEmojis({ packId, stickerIds, emojis: tags });
    await expect(publishLocalPack(mutations, input)).rejects.toThrow(/Retry/);
    expect(emit.mock.calls.at(-1)?.[0].type).toBe("publish_failed");
    expect(create).toHaveBeenCalledTimes(1);
    expect(cover).toHaveBeenCalledTimes(1);
    const resumed = fakeSession(settings, library);
    const recreate = vi.spyOn(resumed.client, "createNewStickerSet");
    const retry = vi
      .spyOn(resumed.client, "setStickerSetThumbnail")
      .mockResolvedValue();
    vi.spyOn(resumed.client, "getStickerSet").mockResolvedValue(remoteSet());
    await publishLocalPack(resumed.mutations, input);
    await publishLocalPack(resumed.mutations, input);
    expect(recreate).not.toHaveBeenCalled();
    expect(retry).toHaveBeenCalledTimes(1);
  },
  60000,
);

mediaTest(
  "blocks remote drift before any write and retries a lost removal acknowledgement without deleting twice",
  async () => {
    const { settings, library, generate } = await createTestLibrary();
    const file = generate("source.webm", "-t", "0.2", "-c:v", "libvpx-vp9");
    const { client, mutations, mirrorService } = fakeSession(settings, library);
    let remote = remoteSet();
    const { record } = await mirrorService.upsertStickerSet({
      stickerSet: remote,
      thumbnailPath: null,
    });
    const packId = record.id;
    for (const item of record.stickers) {
      await library.writeTelegramStickerFile({
        packId,
        stickerId: item.id,
        sourceFilePath: file,
      });
    }
    await library.deleteSticker({ packId, stickerId: record.stickers[1]!.id });
    await library.renamePack({ packId, name: "Updated" });
    const rename = vi
      .spyOn(client, "setStickerSetTitle")
      .mockImplementation(async (input) => {
        remote.title = input.title;
      });
    const remove = vi
      .spyOn(client, "removeStickerFromSet")
      .mockImplementation(async () => {
        remote = remoteSet(["1"]);
        throw Error("lost response");
      });
    vi.spyOn(client, "getStickerSet")
      .mockResolvedValueOnce(remoteSet(["1", "2", "3"]))
      .mockImplementation(async () => remote);
    await expect(updateTelegramPack(mutations, { packId })).rejects.toThrow(
      /changed/,
    );
    expect(rename).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    await expect(updateTelegramPack(mutations, { packId })).rejects.toThrow(
      /lost response/,
    );
    expect((await library.getPack(packId)).pack.telegram?.dirty).toBe(true);
    expect(remove).toHaveBeenCalledWith({
      stickerSetId: "91",
      fileId: "remote-2",
    });
    await updateTelegramPack(mutations, { packId });
    await updateTelegramPack(mutations, { packId });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(rename).toHaveBeenCalledTimes(1);
    expect(await library.getTelegramPacksWithPendingEdits()).toEqual([]);
  },
  60000,
);

mediaTest(
  "checkpoints additions before moving on to the next local sticker",
  async () => {
    const { settings, library, generate } = await createTestLibrary();
    const file = generate("source.webm", "-t", "0.2", "-c:v", "libvpx-vp9");
    const { client, mutations, mirrorService } = fakeSession(settings, library);
    let remote = remoteSet(["1"]);
    const { record } = await mirrorService.upsertStickerSet({
      stickerSet: remote,
      thumbnailPath: null,
    });
    const packId = record.id;
    await library.writeTelegramStickerFile({
      packId,
      stickerId: record.stickers[0]!.id,
      sourceFilePath: file,
    });
    const { imported } = await library.importFiles(packId, [file, file]);
    const stickerIds = imported.map((s) => s.id);
    await new ConverterService(library).convert({ packId, stickerIds });
    await library.setManyStickerEmojis({ packId, stickerIds, emojis: tags });
    vi.spyOn(client, "getStickerSet").mockImplementation(async () => remote);
    const add = vi
      .spyOn(client, "addStickerToSet")
      .mockImplementationOnce(async () => {
        remote = remoteSet(["1", "2"]);
      })
      .mockRejectedValueOnce(Error("interrupted"))
      .mockImplementationOnce(async () => {
        remote = remoteSet(["1", "2", "3"]);
      });
    await expect(updateTelegramPack(mutations, { packId })).rejects.toThrow(
      /interrupted/,
    );
    expect(
      (await library.getPack(packId)).stickers[1]?.telegram?.stickerId,
    ).toBe("2");
    await updateTelegramPack(mutations, { packId });
    expect(add).toHaveBeenCalledTimes(3);
    expect((await library.getPack(packId)).stickers).toHaveLength(3);
    expect(await library.getTelegramPacksWithPendingEdits()).toEqual([]);
  },
  60000,
);

it("creates the full set in one request and rejects an unconfirmed result", async () => {
  const { root } = await createTestLibrary();
  const invoke = vi.fn(async (_request: Record<string, unknown>) => ({
    id: "91",
  }));
  const service = new TelegramTdlibStickerService(
    () => ({
      invoke,
      close: async () => {},
      isClosed: () => false,
      on: () => {},
    }),
    async () => ({ id: 42, displayName: "Test", username: null }),
  );
  const input = {
    title: "Sample",
    shortName: "sample_pack",
    stickers: ["one", "two"].map((name) => ({
      format: "video" as const,
      stickerPath: path.join(root, name + ".webm"),
      emojis: tags,
    })),
  };
  await expect(service.createNewStickerSet(input)).resolves.toBe("91");
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls[0]?.[0].stickers).toHaveLength(2);
  invoke.mockResolvedValueOnce({ id: "" });
  await expect(service.createNewStickerSet(input)).rejects.toThrow(/confirm/);
  await expect(service.getOwnedStickerSets()).rejects.toThrow(/inventory/);
});
