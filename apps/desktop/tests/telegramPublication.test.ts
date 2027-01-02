// @vitest-environment node
import fs from "node:fs/promises";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { createTestLibrary, tags, mediaTest } from "./testLibrary";
import {
  compareProject,
  loadReview,
  resolveReview,
} from "../src/main/services/telegram/pack/projectReview";
import type { SettingsService } from "../src/main/services/settingsService";
import { LibraryService } from "../src/main/services/library/service";
import { ConverterService } from "../src/main/services/converter/service";
import { TelegramService } from "../src/main/services/telegram/service";
import { TelegramMirrorService } from "../src/main/services/telegram/mirror/service";
import { mapStickerSet } from "../src/main/services/telegram/tdlib/stickerMapping";
import { TelegramTdlibStickerService } from "../src/main/services/telegram/tdlib/stickers";
import { TelegramTdlibService } from "../src/main/services/telegram/tdlib/service";
import {
  TelegramAuthService,
  createDefaultState,
  describeUnsupportedStickerSet,
} from "../src/main/services/telegram/auth/service";
import { TelegramSyncService } from "../src/main/services/telegram/sync/service";
import { TelegramSecretsService } from "../src/main/services/telegram/secrets/service";
import {
  publishLocalPack,
  unlockUnsentDraft,
} from "../src/main/services/telegram/pack/publisher";
import { updateTelegramPack } from "../src/main/services/telegram/pack/updater";
import { assertRemoteBaseline } from "../src/main/services/telegram/pack/updateStickers";
import { getStickerStatus } from "../src/renderer/components/stickerList/stickerStatus";

function remoteSet(ids = ["1", "2"], format = "stickerFormatWebm") {
  return mapStickerSet({
    id: "91",
    name: "sample_pack",
    title: "Sample",
    emojis: ids.map(() => ({ emojis: tags })),
    stickers: ids.map((id) => ({
      emoji: "🙂",
      format: { _: format },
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

it("completes unsupported sync without rewriting matching metadata", async () => {
  const { settings, library } = await createTestLibrary();
  const { syncService, mirrorService, emit } = fakeSession(settings, library);
  const mark = vi.spyOn(mirrorService, "markPackSyncState");
  const remote = remoteSet(["1"], "stickerFormatWebp");

  const packId = await syncService.syncRemoteStickerSet(remote);

  expect(mark).not.toHaveBeenCalled();
  expect((await library.getPack(packId)).pack.telegram).toMatchObject({
    syncState: "unsupported",
    lastSyncError: describeUnsupportedStickerSet(remote),
  });
  expect(emit).toHaveBeenCalledExactlyOnceWith({
    type: "pack_sync_completed",
    packId,
    stickerSetId: remote.stickerSetId,
  });
});

it.each(["error", "unsupported"] as const)(
  "repairs mismatched metadata when upsert returns an existing %s pack",
  async (syncState) => {
    const { settings, library } = await createTestLibrary();
    const { syncService, mirrorService, emit } = fakeSession(settings, library);
    const remote = remoteSet(["1"], "stickerFormatWebp");
    const error = describeUnsupportedStickerSet(remote);
    const existing = await mirrorService.upsertStickerSet({
      stickerSet: remote,
      thumbnailPath: null,
      includeStickers: false,
      syncState,
      lastSyncError: syncState === "unsupported" ? "Previous error" : error,
    });
    vi.spyOn(mirrorService, "upsertStickerSet").mockResolvedValueOnce(existing);

    const packId = await syncService.syncRemoteStickerSet(remote);

    expect((await library.getPack(packId)).pack.telegram).toMatchObject({
      syncState: "unsupported",
      lastSyncError: error,
    });
    expect(emit).toHaveBeenCalledExactlyOnceWith({
      type: "pack_sync_completed",
      packId,
      stickerSetId: remote.stickerSetId,
    });
  },
);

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

it("restores drafts and finishes without listing packs when Telegram returns no sets", async () => {
  const { settings, library } = await createTestLibrary();
  const { syncService, client, emit } = fakeSession(settings, library);
  const restore = vi.spyOn(library, "restoreTelegramDrafts");
  const fetchSets = vi
    .spyOn(client, "getOwnedStickerSets")
    .mockResolvedValue([]);
  const list = vi.spyOn(library, "listPacks");

  await syncService.syncOwnedPacks();

  expect(restore).toHaveBeenCalledExactlyOnceWith(42);
  expect(fetchSets).toHaveBeenCalledTimes(1);
  expect(list).not.toHaveBeenCalled();
  expect(emit.mock.calls).toEqual([
    [{ type: "sync_started" }],
    [{ type: "sync_finished", packIds: [] }],
  ]);
});

it("propagates library errors when Telegram returns owned sets", async () => {
  const { settings, library } = await createTestLibrary();
  const { syncService, client, emit } = fakeSession(settings, library);
  vi.spyOn(client, "getOwnedStickerSets").mockResolvedValue([remoteSet()]);
  vi.spyOn(library, "listPacks").mockRejectedValue(
    Error("Library unavailable"),
  );

  await expect(syncService.syncOwnedPacks()).rejects.toThrow(
    "Library unavailable",
  );
  expect(emit).toHaveBeenCalledExactlyOnceWith({ type: "sync_started" });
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
    const stat = vi.spyOn(fs, "stat");
    await expect(publishLocalPack(mutations, input)).rejects.toThrow(/Retry/);
    expect(
      stat.mock.calls.filter(([file]) => String(file).endsWith(".webm")),
    ).toHaveLength(3);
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
    await expect(
      updateTelegramPack(mutations, {
        packId,
        review: (await loadReview(mutations, packId)).review,
      }),
    ).rejects.toThrow(/changed/);
    expect(rename).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    await expect(
      updateTelegramPack(mutations, {
        packId,
        review: (await loadReview(mutations, packId)).review,
      }),
    ).rejects.toThrow(/lost response/);
    expect((await library.getPack(packId)).pack.telegram?.dirty).toBe(true);
    expect(remove).toHaveBeenCalledWith({
      stickerSetId: "91",
      fileId: "remote-2",
    });
    const { review } = await loadReview(mutations, packId);
    const stat = vi.spyOn(fs, "stat");
    await updateTelegramPack(mutations, { packId, review });
    expect(
      stat.mock.calls.filter(([file]) => String(file).endsWith(".webm")),
    ).toHaveLength(1);
    await updateTelegramPack(mutations, {
      packId,
      review: (await loadReview(mutations, packId)).review,
    });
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
    await expect(
      updateTelegramPack(mutations, {
        packId,
        review: (await loadReview(mutations, packId)).review,
      }),
    ).rejects.toThrow(/interrupted/);
    expect(
      (await library.getPack(packId)).stickers[1]?.telegram?.stickerId,
    ).toBe("2");
    await updateTelegramPack(mutations, {
      packId,
      review: (await loadReview(mutations, packId)).review,
    });
    expect(add).toHaveBeenCalledTimes(3);
    expect((await library.getPack(packId)).stickers).toHaveLength(3);
    expect(await library.getTelegramPacksWithPendingEdits()).toEqual([]);
  },
  60000,
);

it("reviews the latest manifest without checking files until resolving conflicts", async () => {
  const { root, settings, library } = await createTestLibrary();
  const tdlibService = new TelegramTdlibService();
  const telegram = new TelegramService(settings, library, { tdlibService });
  vi.spyOn(
    TelegramAuthService.prototype,
    "requireConnectedState",
  ).mockResolvedValue({
    ...createDefaultState(),
    sessionUser: { id: 42, username: null, displayName: "Fixture" },
  });
  const remote = remoteSet();
  vi.spyOn(tdlibService, "getStickerSet").mockResolvedValue(remote);
  const { record } = await new TelegramMirrorService(library).upsertStickerSet({
    stickerSet: remote,
    thumbnailPath: null,
  });
  const packId = record.id;
  const sourceFilePath = path.join(root, "sample.webm");
  await fs.writeFile(sourceFilePath, "fixture");
  for (const item of record.stickers)
    await library.writeTelegramStickerFile({
      packId,
      stickerId: item.id,
      sourceFilePath,
    });

  const initial = await library.getPack(packId);
  const stat = vi.spyOn(fs, "stat");
  const mediaStats = () =>
    stat.mock.calls.filter(([file]) => String(file).endsWith(".webm"));
  expect(await telegram.review(packId)).toEqual(
    compareProject(initial, remote),
  );
  expect(mediaStats()).toHaveLength(0);

  await fs.unlink(initial.stickers[0]!.absolutePath);
  const other = new LibraryService(settings);
  await other.setStickerEmojis({
    packId,
    stickerId: record.stickers[1]!.id,
    emojis: ["🎉"],
  });
  remote.title = "Changed on Telegram";
  const expected = compareProject(await other.getPack(packId), remote);
  stat.mockClear();
  const review = await telegram.review(packId);
  expect(review).toEqual(expected);
  expect(mediaStats()).toHaveLength(0);

  const resolved = await telegram.resolveReview({
    packId,
    revision: review.revision,
    fingerprint: review.fingerprint,
    choices: { title: "telegram" },
  });
  expect(mediaStats()).toHaveLength(2);
  expect(resolved.stickers[0]!.downloadState).toBe("missing");
});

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

mediaTest(
  "reviews phone edits on a second revision and updates the original link without adding another set",
  async () => {
    const { settings, library, generate } = await createTestLibrary();
    const file = generate("ready.webm", "-t", "0.25", "-c:v", "libvpx-vp9");
    const { id: packId } = await library.createPack({ name: "My originals" });
    const { imported } = await library.importFiles(packId, [file, file]);
    const stickerIds = imported.map((s) => s.id);
    await new ConverterService(library).convert({ packId, stickerIds });
    await library.setManyStickerEmojis({ packId, stickerIds, emojis: tags });
    const { mutations, client, syncService } = fakeSession(settings, library);
    const remote = remoteSet();
    const create = vi
      .spyOn(client, "createNewStickerSet")
      .mockResolvedValue("91");
    vi.spyOn(client, "checkStickerSetName").mockResolvedValue();
    vi.spyOn(client, "getStickerSet").mockImplementation(async () =>
      structuredClone(remote),
    );
    vi.spyOn(client, "getOwnedStickerSets").mockImplementation(async () => [
      structuredClone(remote),
    ]);
    const change = vi
      .spyOn(client, "setStickerEmojis")
      .mockImplementation(async ({ fileId, emojis }) => {
        remote.stickers.find((s) => s.fileId === fileId)!.emojiList = emojis;
      });
    await publishLocalPack(mutations, {
      packId,
      title: "Sample",
      shortName: remote.shortName,
    });
    await library.setManyStickerEmojis({ packId, stickerIds, emojis: ["⭐"] });
    remote.stickers[0]!.emojiList = ["🐈"];
    const mixed = await loadReview(mutations, packId);
    expect(
      mixed.review.rows.filter((row) => row.key.startsWith("item:")),
    ).toMatchObject([
      { key: "item:1", changed: true, conflict: true },
      { key: "item:2", changed: true, conflict: false },
    ]);
    expect(change).not.toHaveBeenCalled();
    remote.stickers[1]!.emojiList = ["🌈"];
    await syncService.syncOwnedPacks();
    expect(await library.listPacks()).toHaveLength(1);
    const { review } = await loadReview(mutations, packId);
    expect(review.rows.filter((r) => r.conflict)).toHaveLength(2);
    const choices = { "item:1": "telegram", "item:2": "project" } as const;
    await expect(
      resolveReview(mutations, {
        packId,
        ...review,
        choices: { "item:1": "project" },
      }),
    ).rejects.toThrow(/each conflict/);
    const draft = await resolveReview(mutations, {
      packId,
      ...review,
      choices,
    });
    expect(change).not.toHaveBeenCalled();
    expect(draft.pack.name).toBe("My originals");
    expect(draft.pack.telegramTitle).toBe("Sample");
    expect(draft.stickers.map((s) => s.emojiList)).toEqual([["🐈"], ["⭐"]]);
    const approved = await loadReview(mutations, packId);
    remote.title = "Changed again";
    await expect(
      updateTelegramPack(mutations, { packId, review: approved.review }),
    ).rejects.toThrow(/changed/);
    expect(change).not.toHaveBeenCalled();
    remote.title = "Sample";
    const fresh = await loadReview(mutations, packId);
    await updateTelegramPack(mutations, { packId, review: fresh.review });
    expect(change).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(remote.stickers.map((s) => s.emojiList)).toEqual([["🐈"], ["⭐"]]);
    const saved = await new LibraryService(settings).getPack(packId);
    expect(saved.pack.telegram).toMatchObject({
      stickerSetId: "91",
      shortName: "sample_pack",
      dirty: false,
    });
    expect(saved.stickers.map((s) => s.sourceRelativePath)).toEqual(
      imported.map((s) => s.sourceRelativePath),
    );
  },
  30000,
);

mediaTest(
  "recovers a lost creation response after restart by checking the owned link first",
  async () => {
    const { library, settings, generate } = await createTestLibrary();
    const { id: packId } = await library.createPack({ name: "Sample" });
    const file = generate("ready.webm", "-t", "0.25", "-c:v", "libvpx-vp9");
    const { imported } = await library.importFiles(packId, [file]);
    const stickerIds = imported.map((s) => s.id);
    await new ConverterService(library).convert({ packId, stickerIds });
    await library.setManyStickerEmojis({ packId, stickerIds, emojis: tags });
    const { mutations, client } = fakeSession(settings, library);
    const input = { packId, title: "Sample", shortName: "sample_pack" };
    vi.spyOn(client, "checkStickerSetName").mockResolvedValue();
    vi.spyOn(client, "createNewStickerSet").mockRejectedValue(Error("timeout"));
    await expect(publishLocalPack(mutations, input)).rejects.toThrow(
      /not confirmed/,
    );
    const reopened = new LibraryService(settings);
    expect((await reopened.getPack(packId)).pack.publication?.shortName).toBe(
      input.shortName,
    );
    const retry = fakeSession(settings, reopened);
    const remote = remoteSet(["1"]);
    vi.spyOn(retry.client, "getOwnedStickerSets").mockResolvedValue([remote]);
    vi.spyOn(retry.client, "getStickerSet").mockResolvedValue(remote);
    const create = vi.spyOn(retry.client, "createNewStickerSet");
    const download = vi.spyOn(retry.client, "downloadFile");
    const media = {
      fileId: "remote-1",
      fileUniqueId: "1",
      numericFileId: 1,
      localPath: file,
      isDownloaded: true,
      size: 1,
      downloadedSize: 1,
    };
    download.mockResolvedValueOnce({
      ...media,
      localPath: generate("other.webm", "-t", "0.5", "-c:v", "libvpx-vp9"),
    });
    await retry.syncService.syncOwnedPacks();
    await expect(publishLocalPack(retry.mutations, input)).rejects.toThrow(
      /media/i,
    );
    expect((await reopened.getPack(packId)).pack.telegram).toBeUndefined();
    expect((await reopened.getPack(packId)).pack.publication).toBeDefined();
    download.mockResolvedValue(media);
    await publishLocalPack(retry.mutations, input);
    expect(download).toHaveBeenCalledTimes(2);
    expect(create).not.toHaveBeenCalled();
    expect(await reopened.listPacks()).toHaveLength(1);
    expect((await reopened.getPack(packId)).pack.telegram?.stickerSetId).toBe(
      "91",
    );
  },
  30000,
);

mediaTest(
  "recognizes an accepted sticker after a dropped add response and avoids uploading it twice",
  async () => {
    const { library, settings, generate } = await createTestLibrary();
    const file = generate("add.webm", "-t", "0.4", "-c:v", "libvpx-vp9");
    const { client, mirrorService, mutations } = fakeSession(settings, library);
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
    const { imported } = await library.importFiles(packId, [file]);
    const stickerIds = imported.map((s) => s.id);
    await new ConverterService(library).convert({ packId, stickerIds });
    await library.setManyStickerEmojis({ packId, stickerIds, emojis: tags });
    vi.spyOn(client, "getStickerSet").mockImplementation(async () =>
      structuredClone(remote),
    );
    const add = vi
      .spyOn(client, "addStickerToSet")
      .mockImplementation(async () => {
        remote = remoteSet(["1", "2"]);
        throw Error("Lost add response");
      });
    await expect(
      updateTelegramPack(mutations, {
        packId,
        review: (await loadReview(mutations, packId)).review,
      }),
    ).rejects.toThrow("Lost add response");
    expect(add).toHaveBeenCalledTimes(1);
    const reopened = new LibraryService(settings);
    const retry = fakeSession(settings, reopened);
    vi.spyOn(retry.client, "getStickerSet").mockResolvedValue(remote);
    vi.spyOn(retry.client, "downloadFile").mockResolvedValue({
      fileId: "remote-2",
      fileUniqueId: "2",
      numericFileId: 1,
      localPath: file,
      isDownloaded: true,
      size: 1,
      downloadedSize: 1,
    });
    const secondAdd = vi.spyOn(retry.client, "addStickerToSet");
    const phoneFile = generate("phone.webm", "-t", "0.2", "-c:v", "libvpx-vp9");
    const withPhoneEdit = remoteSet(["1", "3", "2"]);
    vi.mocked(retry.client.getStickerSet).mockResolvedValueOnce(withPhoneEdit);
    vi.mocked(retry.client.downloadFile).mockResolvedValueOnce({
      fileId: "remote-3",
      fileUniqueId: "3",
      numericFileId: 3,
      localPath: phoneFile,
      isDownloaded: true,
      size: 1,
      downloadedSize: 1,
    });
    const combined = await loadReview(retry.mutations, packId);
    expect(
      combined.review.rows.filter((row) => row.conflict).map((row) => row.key),
    ).toEqual(["new:3"]);
    expect(combined.details.stickers[1]?.telegram?.stickerId).toBe("2");
    const { review } = await loadReview(retry.mutations, packId);
    expect(review.rows.every((row) => !row.conflict)).toBe(true);
    await updateTelegramPack(retry.mutations, { packId, review });
    expect(secondAdd).not.toHaveBeenCalled();
    const done = await reopened.getPack(packId);
    expect(done.stickers[1]?.telegram?.stickerId).toBe("2");
    expect(done.stickers[1]?.sourceRelativePath).toBe(
      imported[0]?.sourceRelativePath,
    );
    expect(done.pack.telegram?.inFlight).toBeUndefined();
  },
  30000,
);

mediaTest(
  "brings a phone addition, removal and reorder into the draft without sending a write",
  async () => {
    const { library, settings, generate } = await createTestLibrary();
    const file = generate("phone.webm", "-t", "0.25", "-c:v", "libvpx-vp9");
    const { client, mirrorService, mutations } = fakeSession(settings, library);
    const { record } = await mirrorService.upsertStickerSet({
      stickerSet: remoteSet(["1", "2", "3"]),
      thumbnailPath: null,
    });
    const packId = record.id;
    for (const item of record.stickers)
      await library.writeTelegramStickerFile({
        packId,
        stickerId: item.id,
        sourceFilePath: file,
      });
    const remote = remoteSet(["3", "4", "1"]);
    vi.spyOn(client, "getStickerSet").mockResolvedValue(remote);
    vi.spyOn(client, "downloadFile").mockResolvedValue({
      fileId: "remote-4",
      fileUniqueId: "4",
      numericFileId: 1,
      localPath: file,
      isDownloaded: true,
      size: 1,
      downloadedSize: 1,
    });
    const remove = vi.spyOn(client, "removeStickerFromSet");
    const { review } = await loadReview(mutations, packId);
    const choices = {
      "item:2": "telegram",
      "new:4": "telegram",
      order: "telegram",
    } as const;
    const merged = await resolveReview(mutations, {
      ...review,
      packId,
      choices,
    });
    expect(merged.stickers.map((s) => s.telegram?.stickerId)).toEqual([
      "3",
      "4",
      "1",
    ]);
    expect(
      (await loadReview(mutations, packId)).review.rows.filter(
        (row) => row.changed,
      ),
    ).toEqual([]);
    await updateTelegramPack(mutations, {
      packId,
      review: (await loadReview(mutations, packId)).review,
    });
    expect(remove).not.toHaveBeenCalled();
  },
  30000,
);

it("unlocks an interrupted first upload only after confirming the link is unused", async () => {
  const { library, settings, root } = await createTestLibrary();
  const { id: packId } = await library.createPack({ name: "Sample" });
  const files = ["one.webm", "two.webm"].map((name) => path.join(root, name));
  for (const file of files) await fs.writeFile(file, "fixture");
  const { imported } = await library.importFiles(packId, files);
  await library.recordConversionResults(
    packId,
    imported.map(({ id }, index) => ({
      stickerId: id,
      mode: "sticker",
      stagedPath: files[index]!,
      sizeBytes: 7,
    })),
  );
  const { mutations, client } = fakeSession(settings, library);
  const pending = {
    accountId: 42,
    title: "Sample",
    shortName: "sample_pack",
    signature: "original",
  };
  const saved = await library.savePublication(
    await library.getPack(packId),
    pending,
  );
  const input = { packId, revision: saved.pack.updatedAt };
  const reopened = new LibraryService(settings);
  await expect(
    reopened.renamePack({ packId, name: "Changed" }),
  ).rejects.toThrow(/unlock/);
  await expect(reopened.deletePack({ packId })).rejects.toThrow(/unlock/);
  expect((await reopened.getPack(packId)).pack.updatedAt).toBe(input.revision);
  vi.spyOn(client, "getOwnedStickerSets")
    .mockResolvedValueOnce([remoteSet()])
    .mockResolvedValue([]);
  const available = vi
    .spyOn(client, "checkStickerSetName")
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue();
  const create = vi.spyOn(client, "createNewStickerSet");
  await expect(unlockUnsentDraft(mutations, input)).rejects.toThrow(
    /already has/,
  );
  expect(available).not.toHaveBeenCalled();
  await expect(unlockUnsentDraft(mutations, input)).rejects.toThrow(/offline/);
  expect((await library.getPack(packId)).pack.publication).toEqual(pending);
  const stat = vi.spyOn(fs, "stat");
  await unlockUnsentDraft(mutations, input);
  expect(
    stat.mock.calls.filter(([file]) => String(file).endsWith(".webm")),
  ).toHaveLength(0);
  const unlocked = await reopened.getPack(packId);
  expect(unlocked.pack.publication).toBeUndefined();
  expect(unlocked.stickers).toEqual(saved.stickers);
  await reopened.renamePack({ packId, name: "Changed" });
  expect(create).not.toHaveBeenCalled();
  await expect(unlockUnsentDraft(mutations, input)).rejects.toThrow(
    /status changed/,
  );
});

it("resumes queued media with one state write before each download attempt", async () => {
  const { root, settings, library } = await createTestLibrary();
  const remote = remoteSet(["1"]);
  remote.stickers[0]!.numericFileId = 1;
  const { record } = await new TelegramMirrorService(library).upsertStickerSet({
    stickerSet: remote,
    thumbnailPath: null,
  });
  const packId = record.id;
  const stickerId = record.stickers[0]!.id;
  await library.setTelegramStickerDownloadState({
    packId,
    stickerId,
    downloadState: "queued",
  });

  const reopened = new LibraryService(settings);
  const { syncService, client } = fakeSession(settings, reopened);
  const writes = vi.spyOn(reopened, "setTelegramStickerDownloadState");
  vi.spyOn(client, "getStickerSet").mockResolvedValue(remote);
  const localPath = path.join(root, "download.webm");
  await fs.writeFile(localPath, "fixture");
  const download = vi
    .spyOn(client, "downloadFile")
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue({
      ...remote.stickers[0]!,
      localPath,
      isDownloaded: true,
      size: 7,
      downloadedSize: 7,
    });

  await syncService.downloadPackMedia({ packId });
  expect((await reopened.getPack(packId)).stickers[0]?.downloadState).toBe(
    "failed",
  );
  await syncService.downloadPackMedia({ packId });
  expect((await reopened.getPack(packId)).stickers[0]?.downloadState).toBe(
    "ready",
  );
  expect(download).toHaveBeenCalledTimes(2);
  expect(writes).toHaveBeenCalledBefore(download);
  expect(writes.mock.calls.map(([input]) => input.downloadState)).toEqual([
    "downloading",
    "failed",
    "downloading",
  ]);
});
