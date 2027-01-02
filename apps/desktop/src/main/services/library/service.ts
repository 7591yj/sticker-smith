import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import type {
  FillEmptyEmojisInput,
  ImportResult,
  ReorderStickerInput,
  ExportProfile,
  Trim,
  PackRevisionInput,
  TelegramTitleInput,
  StickerPack,
  StickerPackDetails,
  StickerPackRecord,
} from "@sticker-smith/shared";
import type { SettingsService } from "../settingsService";
import { compactStickerOrders } from "../pack/normalizer";
import {
  applyConversionResult,
  collectFiles,
  findStickerOrThrow,
  importStickerFiles,
  markTelegramMirrorStale,
  removeStickers,
  planStickerRename,
  reorderStickers,
  setPackIconSticker,
  slugify,
} from "./helpers";
import { hydratePackDetails, PackRepository } from "../pack/repository";
import { TelegramMirrorStore } from "../telegram/mirror/store";
import { pathExists, sha256ForFile } from "../../utils/fsUtils";
import { nowIso } from "../../utils/timeUtils";

export type DraftGuard = (revision: string) => void;

type OutputChange = { source: string; target: string; replace?: boolean };

// Keep originals until pack.json commits. A failed commit must leave staged files
// available for the converter's per-item retries.
async function commitOutputs(
  changes: OutputChange[],
  save: () => Promise<void>,
) {
  const rollback: Array<() => Promise<void>> = [];
  const cleanup: string[] = [];
  const preparedParents = new Set<string>();
  try {
    for (const { source, target, replace } of changes) {
      const parent = path.dirname(target);
      if (!preparedParents.has(parent)) {
        await fs.mkdir(parent, { recursive: true });
        preparedParents.add(parent);
      }
      if (replace && (await pathExists(target))) {
        const backup = `${target}.${randomUUID()}.bak`;
        await fs.copyFile(target, backup, fs.constants.COPYFILE_EXCL);
        rollback.push(() => fs.rename(backup, target));
        cleanup.push(backup);
        await fs.rename(source, target);
        rollback.push(() => fs.rename(target, source));
      } else {
        await fs.copyFile(source, target, fs.constants.COPYFILE_EXCL);
        rollback.push(() => fs.unlink(target));
        cleanup.push(source);
      }
    }
    await save();
  } catch (error) {
    for (const undo of rollback.reverse()) await undo().catch(console.error);
    throw error;
  }
  await Promise.all(
    cleanup.map((file) => fs.unlink(file).catch(console.error)),
  );
}

type Edit =
  | "emoji edit"
  | "reorder"
  | "deletion"
  | "pack rename"
  | "title change";
type HistoryEntry = { edit: Edit; record: StickerPackRecord };
type UpdateSnapshot = (
  snapshot: StickerPackRecord,
  current: StickerPackRecord,
) => void;

export class LibraryService {
  private readonly history = new Map<
    string,
    { revision: string; undo: HistoryEntry[]; redo: HistoryEntry[] }
  >();
  private readonly repo: PackRepository;
  private readonly telegramMirrorStore: TelegramMirrorStore;

  constructor(settingsService: SettingsService) {
    this.repo = new PackRepository(settingsService);
    this.telegramMirrorStore = new TelegramMirrorStore(
      this.repo,
      settingsService,
    );
  }

  private async mutatePackRecord(
    packId: string,
    action: (
      record: StickerPackRecord,
      rootPath: string,
      changes: OutputChange[],
    ) => Promise<void | false> | void | false,
    historyAction?: Edit | UpdateSnapshot | "publication",
    guard?: DraftGuard,
  ) {
    return this.repo.withPackMutationLock(packId, async () => {
      const { record, rootPath } = await this.repo.readPackRecordById(packId);
      const revision = record.updatedAt;
      guard?.(revision);
      if (record.publication && historyAction !== "publication")
        throw Error(
          "Resume the interrupted upload or unlock the draft before editing.",
        );
      const previous =
        typeof historyAction === "string" && historyAction !== "publication"
          ? { edit: historyAction, record: structuredClone(record) }
          : null;
      const changes: OutputChange[] = [];
      if ((await action(record, rootPath, changes)) === false)
        return hydratePackDetails(record, rootPath);
      guard?.(record.updatedAt);
      compactStickerOrders(record);
      await commitOutputs(changes, () =>
        this.repo.writePackRecord(rootPath, record),
      );
      const history = this.history.get(packId);
      if (previous) {
        const records = history?.revision === revision ? history.undo : [];
        this.history.set(packId, {
          revision: record.updatedAt,
          undo: [...records.slice(-19), previous],
          redo: [],
        });
      } else if (
        typeof historyAction === "function" &&
        history?.revision === revision
      ) {
        for (const entry of [...history.undo, ...history.redo])
          historyAction(entry.record, record);
        history.revision = record.updatedAt;
      } else this.history.delete(packId);
      return hydratePackDetails(record, rootPath);
    });
  }

  undo(input: PackRevisionInput) {
    return this.restoreEdit(input, "undo");
  }

  redo(input: PackRevisionInput) {
    return this.restoreEdit(input, "redo");
  }

  private restoreEdit(
    { packId, revision }: PackRevisionInput,
    direction: "undo" | "redo",
  ) {
    return this.repo.withPackMutationLock(packId, async () => {
      const { record, rootPath } = await this.repo.readPackRecordById(packId);
      const history = this.history.get(packId);
      const target = history?.[direction].at(-1);
      if (
        !target ||
        !history ||
        record.updatedAt !== revision ||
        history.revision !== revision
      )
        throw Error(
          "This pack changed. The requested edit is no longer available.",
        );
      const restored = { ...target.record, updatedAt: revision };
      await this.repo.writePackRecord(rootPath, restored);
      history[direction].pop();
      history[direction === "undo" ? "redo" : "undo"].push({
        record,
        edit: target.edit,
      });
      history.revision = restored.updatedAt;
      return hydratePackDetails(restored, rootPath);
    });
  }

  noteTelegramChanges(packId: string, revision: string, changed: boolean) {
    return this.repo.withPackMutationLock(packId, async () => {
      const { record, rootPath } = await this.repo.readPackRecordById(packId);
      if (!record.telegram || record.updatedAt !== revision) return;
      record.telegram.remoteChanged = changed;
      if (record.telegram.syncState === "syncing")
        record.telegram.syncState = record.telegram.dirty ? "stale" : "idle";
      await this.repo.writePackRecord(rootPath, record);
      const history = this.history.get(packId);
      if (history?.revision === revision) {
        history.revision = record.updatedAt;
        for (const entry of [...history.undo, ...history.redo])
          if (entry.record.telegram)
            entry.record.telegram.remoteChanged = changed;
      }
    });
  }

  saveExportProfile(packId: string, profile: ExportProfile) {
    return this.mutatePackRecord(
      packId,
      (record) => {
        if (
          record.exportProfile?.folder === profile.folder &&
          record.exportProfile.numbered === profile.numbered
        )
          return false;
        record.exportProfile = profile;
      },
      (snapshot) => {
        snapshot.exportProfile = profile;
      },
    );
  }

  setTelegramTitle({ packId, revision, title }: TelegramTitleInput) {
    return this.mutatePackRecord(
      packId,
      (record) => {
        if (record.updatedAt !== revision)
          throw Error("Project changed. Review it again.");
        record.telegramTitle = title ?? undefined;
        if (record.telegram) {
          record.telegram.baselineTitle ??= record.telegram.title;
          record.telegram.title = title ?? record.name;
          markTelegramMirrorStale(record);
        }
      },
      "title change",
    );
  }

  savePublication(
    details: StickerPackDetails,
    publication: StickerPackRecord["publication"],
  ) {
    return this.mutatePackRecord(
      details.pack.id,
      (record) => {
        if (record.updatedAt !== details.pack.updatedAt)
          throw Error("Project changed. Review it again.");
        record.publication = publication;
        if (publication) record.telegramShortName = publication.shortName;
      },
      "publication",
    );
  }

  async getReviewManifest(packId: string) {
    const { record, rootPath } = await this.repo.readPackRecordById(packId);
    return hydratePackDetails(record, rootPath);
  }

  // Commit a main-process review plan only if the source still matches the review.
  saveReviewedProject(
    details: StickerPackDetails,
    downloads = new Map<string, string>(),
  ) {
    return this.mutatePackRecord(
      details.pack.id,
      (record, rootPath, changes) => {
        const { pack } = details;
        if (record.updatedAt !== pack.updatedAt)
          throw Error("Project changed. Your edits were kept. Review again.");
        record.telegram = pack.telegram;
        record.telegramTitle = pack.telegramTitle;
        record.publication = undefined;
        record.telegramShortName = pack.telegram?.shortName;
        record.iconStickerId = pack.iconStickerId;
        record.stickers = details.stickers.map(({ absolutePath, ...item }) => {
          const source = downloads.get(item.id);
          if (source)
            changes.push({
              source,
              target: path.join(rootPath, "webm", item.relativePath),
            });
          return item;
        });
      },
      "publication",
    );
  }

  async getPackRootPath(packId: string) {
    const { rootPath } = await this.repo.readPackRecordById(packId);
    return rootPath;
  }
  recoveryFolders() {
    return this.repo.recoveryFolders();
  }
  async getPackRevision(packId: string) {
    const { record } = await this.repo.readPackRecordById(packId);
    return record.updatedAt;
  }
  async listPacks(): Promise<StickerPack[]> {
    return this.repo.listPacks();
  }
  async getPack(packId: string, stickerIds?: ReadonlySet<string>) {
    return this.withHistory(await this.repo.getPack(packId, stickerIds));
  }
  private withHistory(details: StickerPackDetails) {
    const history = this.history.get(details.pack.id);
    if (history && history.revision === details.pack.updatedAt) {
      details.canUndo = history.undo.length > 0;
      details.canRedo = history.redo.length > 0;
      details.undoLabel = history.undo.at(-1)?.edit;
      details.redoLabel = history.redo.at(-1)?.edit;
    }
    return details;
  }
  getPreviewStickers(packId: string, stickerIds: ReadonlySet<string>) {
    return this.repo.getPreviewStickers(packId, stickerIds);
  }
  async findPackByTelegramStickerSetId(stickerSetId: string) {
    return this.repo.findPackByTelegramStickerSetId(stickerSetId);
  }

  getTelegramPacksWithPendingEdits() {
    return this.repo.getTelegramPacksWithPendingEdits();
  }

  async createPack(input: { name: string }): Promise<StickerPack> {
    await this.repo.ensureReady();
    const id = randomUUID();
    const slug = `${slugify(input.name)}-${id}`;
    const rootPath = path.join(this.repo.getPacksRoot(), slug);
    const now = nowIso();
    const record: StickerPackRecord = {
      schemaVersion: 4,
      id,
      source: "local",
      name: input.name,
      slug,
      iconStickerId: null,
      telegramShortName: null,
      createdAt: now,
      updatedAt: now,
      stickers: [],
    };
    await this.repo.writePackRecord(rootPath, record);
    return hydratePackDetails(record, rootPath).pack;
  }

  async renamePack(
    input: { packId: string; name: string },
    guard?: DraftGuard,
  ) {
    const details = await this.mutatePackRecord(
      input.packId,
      (record) => {
        record.name = input.name;
        record.slug = slugify(input.name);
        if (record.telegram) {
          record.telegram.baselineTitle ??= record.telegram.title;
          record.telegram.title = record.telegramTitle ?? input.name;
        }
        markTelegramMirrorStale(record);
      },
      "pack rename",
      guard,
    );
    return details.pack;
  }

  async checkpointTelegramUpdate(details: StickerPackDetails) {
    return this.mutatePackRecord(details.pack.id, (record) => {
      if (!record.telegram || record.updatedAt !== details.pack.updatedAt)
        throw Error("Draft changed during update. Local edits were kept.");
      record.telegram = details.pack.telegram;
      for (const item of details.stickers)
        findStickerOrThrow(record, item.id).telegram = item.telegram;
      markTelegramMirrorStale(record);
    });
  }

  async archiveTelegramPacks(accountId?: number) {
    for (const pack of await this.listPacks()) {
      if (pack.source === "telegram")
        await this.repo.archive(pack.id, accountId);
    }
  }

  restoreTelegramDrafts(accountId: number) {
    return this.repo.restoreTelegramDrafts(accountId);
  }

  async deletePack(input: { packId: string }) {
    await this.repo.archive(input.packId);
  }

  async setPackTelegramShortName(input: {
    packId: string;
    shortName: string | null;
  }) {
    const details = await this.mutatePackRecord(input.packId, (record) => {
      if (record.source !== "local")
        throw new Error("Only local packs can store a Telegram short name.");
      record.telegramShortName = input.shortName;
    });
    return details.pack;
  }

  async setPackIcon(input: { packId: string; stickerId: string | null }) {
    const details = await this.mutatePackRecord(
      input.packId,
      (record, rootPath) => {
        setPackIconSticker(record, rootPath, input.stickerId);
      },
    );
    return details.pack;
  }

  async importFiles(
    packId: string,
    filePaths: string[],
    pendingIcon = false,
    guard?: DraftGuard,
  ): Promise<ImportResult> {
    let result: ImportResult = { imported: [], skipped: [] };
    await this.mutatePackRecord(
      packId,
      async (record, rootPath) => {
        result = await importStickerFiles(
          record,
          rootPath,
          filePaths,
          pendingIcon,
        );
        if (!result.imported.length) return false;
        markTelegramMirrorStale(record);
      },
      undefined,
      guard,
    );
    return result;
  }

  async importDirectory(
    packId: string,
    directoryPath: string,
  ): Promise<ImportResult> {
    return this.importFiles(packId, await collectFiles(directoryPath));
  }

  async setStickerEmojis(input: {
    packId: string;
    stickerId: string;
    emojis: string[];
  }) {
    return this.mutatePackRecord(
      input.packId,
      (record) => {
        findStickerOrThrow(record, input.stickerId).emojiList = [
          ...input.emojis,
        ];
        markTelegramMirrorStale(record);
      },
      "emoji edit",
    );
  }

  async fillEmptyEmojis(
    { packId, assignments }: FillEmptyEmojisInput,
    guard?: DraftGuard,
  ) {
    return this.mutatePackRecord(
      packId,
      (record) => {
        const stickers = new Map(
          record.stickers.map((item) => [item.id, item]),
        );
        let changed = false;
        for (const { stickerId, emojis, expectedSha256 } of assignments) {
          const item = stickers.get(stickerId);
          // Background picks can arrive after the creator has edited the gallery.
          // Skip stale items under the pack lock. Manual review stays atomic.
          if (
            expectedSha256 &&
            (item?.sha256 !== expectedSha256 ||
              item.emojiList.length ||
              (item.downloadState && item.downloadState !== "ready") ||
              record.publication ||
              record.telegram?.inFlight)
          )
            continue;
          if (!item || item.emojiList.length) {
            throw Error(
              "Stickers changed during review. Reopen review to refresh the list.",
            );
          }
          item.emojiList = [...emojis];
          changed = true;
        }
        if (!changed) return false;
        markTelegramMirrorStale(record);
      },
      "emoji edit",
      guard,
    );
  }

  async undoEmojiFill({ packId, assignments }: FillEmptyEmojisInput) {
    return this.mutatePackRecord(packId, (record) => {
      const filled = new Map(
        assignments.map(({ stickerId, emojis }) => [stickerId, emojis]),
      );
      for (const item of record.stickers) {
        const expected = filled.get(item.id);
        if (
          expected &&
          expected.length === item.emojiList.length &&
          expected.every((emoji, index) => item.emojiList[index] === emoji)
        ) {
          item.emojiList = [];
        }
      }
      markTelegramMirrorStale(record);
    });
  }

  async setManyStickerEmojis(
    input: {
      packId: string;
      stickerIds: string[];
      emojis: string[];
    },
    guard?: DraftGuard,
  ) {
    return this.mutatePackRecord(
      input.packId,
      (record) => {
        for (const stickerId of [...new Set(input.stickerIds)]) {
          findStickerOrThrow(record, stickerId).emojiList = [...input.emojis];
        }
        markTelegramMirrorStale(record);
      },
      "emoji edit",
      guard,
    );
  }

  async reorderSticker(input: ReorderStickerInput, guard?: DraftGuard) {
    const ids = "stickerIds" in input ? input.stickerIds : [input.stickerId];
    return this.mutatePackRecord(
      input.packId,
      (record) => {
        reorderStickers(record, ids, input.beforeStickerId);
        markTelegramMirrorStale(record);
      },
      "reorder",
      guard,
    );
  }

  async deleteSticker(input: { packId: string; stickerId: string }) {
    return this.deleteManyStickers({
      packId: input.packId,
      stickerIds: [input.stickerId],
    });
  }

  async deleteManyStickers(input: { packId: string; stickerIds: string[] }) {
    return this.mutatePackRecord(
      input.packId,
      (record) => {
        // Keep managed files available to undo. Export only reads manifest members.
        removeStickers(record, input.stickerIds);
        markTelegramMirrorStale(record);
      },
      "deletion",
    );
  }

  async renameSticker(input: {
    packId: string;
    stickerId: string;
    nextRelativePath: string;
  }) {
    return this.mutatePackRecord(
      input.packId,
      async (record, rootPath, changes) => {
        const change = await planStickerRename(
          record,
          rootPath,
          input.stickerId,
          input.nextRelativePath,
        );
        if (change) changes.push(change);
      },
    );
  }

  async renameManyStickers(input: {
    packId: string;
    stickerIds: string[];
    baseName: string;
  }) {
    if (!input.stickerIds.length) return this.getPack(input.packId);
    return this.mutatePackRecord(
      input.packId,
      async (record, rootPath, changes) => {
        for (const [index, stickerId] of input.stickerIds.entries()) {
          const change = await planStickerRename(
            record,
            rootPath,
            stickerId,
            `${input.baseName}-${index + 1}.webm`,
          );
          if (change) changes.push(change);
        }
      },
    );
  }

  async moveSticker(input: {
    packId: string;
    stickerId: string;
    nextDirectory: string;
  }) {
    const details = await this.getPack(input.packId);
    const sticker = details.stickers.find(
      (item) => item.id === input.stickerId,
    );
    if (!sticker) throw new Error(`Sticker not found: ${input.stickerId}`);
    return this.renameSticker({
      packId: input.packId,
      stickerId: input.stickerId,
      nextRelativePath: path.posix.join(
        input.nextDirectory,
        path.posix.basename(sticker.relativePath),
      ),
    });
  }

  async recordConversionResults(
    packId: string,
    inputs: Array<{
      stickerId: string;
      mode: "icon" | "sticker";
      trim?: Trim;
      stagedPath: string;
      sizeBytes: number;
      sha256?: string;
    }>,
  ) {
    if (!inputs.length) return new Map<string, string | undefined>();
    // Conversion replaces a file on disk. Keep that file's metadata current
    // in both stacks while retaining each snapshot's own emoji and order.
    const converted = new Map<string, StickerPackRecord["stickers"][number]>();
    const refreshMedia: UpdateSnapshot = (snapshot) => {
      for (const sticker of snapshot.stickers) {
        const result = converted.get(sticker.id);
        if (!result) continue;
        sticker.sizeBytes = result.sizeBytes;
        sticker.sha256 = result.sha256;
        sticker.trim = result.trim;
        sticker.downloadState = result.downloadState;
        sticker.updatedAt = result.updatedAt;
        markTelegramMirrorStale(snapshot);
      }
    };
    const saved = await this.mutatePackRecord(
      packId,
      async (record, rootPath, changes) => {
        for (const input of inputs) {
          const sticker = findStickerOrThrow(record, input.stickerId);
          const target = path.join(rootPath, "webm", sticker.relativePath);
          if (!(await fs.stat(input.stagedPath)).isFile())
            throw Error("Expected a staged file");
          changes.push({ source: input.stagedPath, target, replace: true });
          const sha256 =
            input.sha256 ?? (await sha256ForFile(input.stagedPath));
          if (!sha256) throw Error("Could not verify staged file");
          sticker.trim = input.trim;
          applyConversionResult(record, rootPath, {
            ...input,
            sha256,
            outputFileName: sticker.relativePath,
          });
          converted.set(sticker.id, sticker);
        }
      },
      inputs.every((input) => input.mode === "sticker")
        ? refreshMedia
        : undefined,
    );
    const byId = new Map(
      saved.stickers.map((item) => [item.id, item.absolutePath]),
    );
    return new Map(
      inputs.map((item) => [item.stickerId, byId.get(item.stickerId)]),
    );
  }

  async recordConversionResult(
    packId: string,
    input: {
      stickerId: string;
      mode: "icon" | "sticker";
      trim?: Trim;
      stagedPath: string;
      sizeBytes: number;
      sha256?: string;
    },
  ) {
    const paths = await this.recordConversionResults(packId, [input]);
    return paths.get(input.stickerId);
  }

  async recordConversionFailures(packId: string, stickerIds: string[]) {
    if (!stickerIds.length) return;
    return this.mutatePackRecord(packId, (record) => {
      const ids = new Set(stickerIds);
      let changed = false;
      for (const sticker of record.stickers) {
        if (
          !ids.has(sticker.id) ||
          sticker.downloadState === "ready" ||
          sticker.downloadState === "failed"
        )
          continue;
        sticker.downloadState = "failed";
        changed = true;
      }
      if (!changed) return false;
    });
  }

  async recordConversionFailure(packId: string, stickerId: string) {
    return this.recordConversionFailures(packId, [stickerId]);
  }

  async getConversionContext(
    packId: string,
    stickerIds: string[],
    { returnSelectedOnly = false } = {},
  ) {
    const ids = new Set(stickerIds);
    const context = await this.repo.getConversionSelection(packId, ids, {
      returnSelectedOnly,
    });
    if ("stickers" in context) return this.withHistory(context);
    const { selected } = context;
    if (
      selected.some(
        (item) =>
          item.telegram &&
          item.downloadState !== "ready" &&
          !item.sourceRelativePath,
      )
    )
      throw Error("Download the original Telegram media first.");
    const legacy = selected.filter((item) => !item.sourceRelativePath);
    if (!legacy.length) return context;
    // Early v4 stored the only managed copy in webm/, sometimes with the wrong extension.
    const update = this.mutatePackRecord(packId, async (record, rootPath) => {
      const dir = path.join(rootPath, "source");
      await fs.mkdir(dir, { recursive: true });
      for (const item of legacy) {
        const sticker = findStickerOrThrow(record, item.id);
        if (sticker.sourceRelativePath) continue;
        const extension =
          path.extname(sticker.originalFileName ?? "") || ".webm";
        const file = `${randomUUID()}${extension}`;
        const original = path.join(rootPath, "webm", sticker.relativePath);
        if (!(await pathExists(original))) continue;
        await fs.copyFile(original, path.join(dir, file));
        sticker.sourceRelativePath = file;
      }
    });
    const { pack, stickers } = await update;
    return { pack, selected: stickers.filter((item) => ids.has(item.id)) };
  }

  async upsertTelegramMirror(
    input: Parameters<TelegramMirrorStore["upsertTelegramMirror"]>[0],
  ) {
    return this.telegramMirrorStore.upsertTelegramMirror(input);
  }
  async writeTelegramStickerFile(input: {
    packId: string;
    stickerId: string;
    sourceFilePath: string;
    relativePath?: string;
    baselineStickerHash?: string | null;
    baselineEmojiHash?: string | null;
  }) {
    return this.telegramMirrorStore.writeTelegramStickerFile(input);
  }
  async setTelegramStickerDownloadState(
    input: Parameters<
      TelegramMirrorStore["setTelegramStickerDownloadState"]
    >[0],
  ) {
    return this.telegramMirrorStore.setTelegramStickerDownloadState(input);
  }
  async updateTelegramMirrorMetadata(
    input: Parameters<TelegramMirrorStore["updateTelegramMirrorMetadata"]>[0],
  ) {
    return this.telegramMirrorStore.updateTelegramMirrorMetadata(input);
  }
  async syncTelegramThumbnail(
    input: Parameters<TelegramMirrorStore["syncTelegramThumbnail"]>[0],
  ) {
    return this.telegramMirrorStore.syncTelegramThumbnail(input);
  }
}
