import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import type {
  StickerItem,
  StickerPack,
  StickerPackDetails,
  StickerPackRecord,
} from "@sticker-smith/shared";
import { stickerPackRecordSchema } from "@sticker-smith/shared";

import type { SettingsService } from "../settingsService";
import { hasWebmHeader } from "../converter/webmHeader";
import { telegramPackHasPendingEdits } from "./pendingEdits";
import { sortPackRecord } from "./normalizer";
import { isWithinDirectory, pathExists } from "../../utils/fsUtils";

export function resolvePackPaths(rootPath: string) {
  return {
    packFilePath: path.join(rootPath, "pack.json"),
    outputRoot: path.join(rootPath, "webm"),
    sourceRoot: path.join(rootPath, "source"),
  };
}

function readJson(text: string) {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function findIconSticker(record: StickerPackRecord) {
  return record.iconStickerId
    ? (record.stickers.find((sticker) => sticker.id === record.iconStickerId) ??
        null)
    : null;
}

function resolveThumbnailPath(
  record: StickerPackRecord,
  outputRoot: string,
): string | null {
  const iconSticker = findIconSticker(record);

  if (iconSticker) {
    return path.join(outputRoot, iconSticker.relativePath);
  }

  return record.telegram?.thumbnailPath ?? null;
}

function resolveTelegramShortName(record: StickerPackRecord): string | null {
  return record.source === "telegram"
    ? (record.telegram?.shortName ?? null)
    : (record.telegramShortName ?? null);
}

function buildStickerPack(
  record: StickerPackRecord,
  rootPath: string,
): StickerPack {
  const { outputRoot } = resolvePackPaths(rootPath);

  return {
    id: record.id,
    source: record.source,
    name: record.name,
    slug: record.slug,
    rootPath,
    iconStickerId: record.iconStickerId,
    thumbnailPath: resolveThumbnailPath(record, outputRoot),
    stickerCount: record.stickers.filter(
      (s) => s.telegram || s.id !== record.iconStickerId,
    ).length,
    previews: record.stickers
      .filter(
        (s) =>
          (!s.downloadState || s.downloadState === "ready") &&
          s.id !== record.iconStickerId,
      )
      .slice(0, 3)
      .map((s) => path.join(outputRoot, s.relativePath)),
    telegramShortName: resolveTelegramShortName(record),
    telegramTitle: record.telegramTitle,
    publication: record.publication,
    exportProfile: record.exportProfile,
    telegram: record.telegram,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function hydrateStickers(
  stickers: StickerPackRecord["stickers"],
  rootPath: string,
) {
  const { outputRoot } = resolvePackPaths(rootPath);
  return stickers.map((sticker) => ({
    ...sticker,
    absolutePath: path.join(outputRoot, sticker.relativePath),
  }));
}

export function hydratePackDetails(
  record: StickerPackRecord,
  rootPath: string,
): StickerPackDetails {
  return {
    pack: buildStickerPack(record, rootPath),
    stickers: hydrateStickers(record.stickers, rootPath),
  };
}

async function fileStamp(filePath: string): Promise<string | null> {
  try {
    const stat = await fs.stat(filePath, { bigint: true });
    return `${stat.ino}:${stat.ctimeNs}:${stat.mtimeNs}:${stat.size}`;
  } catch {
    return null;
  }
}

type IndexEntry = {
  pack: StickerPack;
  record: StickerPackRecord;
  stamp?: string;
  canBackUpPrimary: boolean;
};

export class PackRepository {
  // A folder is the stable key. IDs and Telegram links can change on disk.
  private readonly index = new Map<string, IndexEntry>();
  private readonly idToRoot = new Map<string, string>();
  private readonly telegramIdToRoot = new Map<string, string>();
  private readonly unreadable = new Set<string>();
  private readonly packMutationQueues = new Map<string, Promise<unknown>>();
  private readyRoot: string | null = null;

  constructor(private readonly settingsService: SettingsService) {}

  async ensureReady() {
    const root = this.settingsService.getLibraryRoot();
    if (this.readyRoot === root) return;
    await this.settingsService.ensureLibrary();
    this.readyRoot = root;
  }

  private setIndexEntry(rootPath: string, entry: IndexEntry) {
    const previous = this.index.get(rootPath);
    if (previous) {
      if (this.idToRoot.get(previous.pack.id) === rootPath) {
        this.idToRoot.delete(previous.pack.id);
      }
      const prevTgId = previous.pack.telegram?.stickerSetId;
      if (prevTgId && this.telegramIdToRoot.get(prevTgId) === rootPath) {
        this.telegramIdToRoot.delete(prevTgId);
      }
    }
    this.index.set(rootPath, entry);
    this.idToRoot.set(entry.pack.id, rootPath);
    const tgId = entry.pack.telegram?.stickerSetId;
    if (tgId) this.telegramIdToRoot.set(tgId, rootPath);
  }

  private deleteIndexEntry(rootPath: string) {
    const previous = this.index.get(rootPath);
    if (!previous) return;
    if (this.idToRoot.get(previous.pack.id) === rootPath) {
      this.idToRoot.delete(previous.pack.id);
    }
    const prevTgId = previous.pack.telegram?.stickerSetId;
    if (prevTgId && this.telegramIdToRoot.get(prevTgId) === rootPath) {
      this.telegramIdToRoot.delete(prevTgId);
    }
    this.index.delete(rootPath);
  }

  getPacksRoot() {
    return path.join(this.settingsService.getLibraryRoot(), "packs");
  }

  async ensurePackDirectories(rootPath: string) {
    const { outputRoot } = resolvePackPaths(rootPath);
    await fs.mkdir(outputRoot, { recursive: true });
  }

  private async readPackRecordWithMeta(rootPath: string): Promise<{
    record: StickerPackRecord;
    canBackUpPrimary: boolean;
  }> {
    const { packFilePath } = resolvePackPaths(rootPath);
    const backupFilePath = `${packFilePath}.bak`;
    const raw = readJson(await fs.readFile(packFilePath, "utf8"));
    const source =
      raw === undefined
        ? JSON.parse(await fs.readFile(backupFilePath, "utf8"))
        : raw;
    // A cached recovery record describes the backup, never the malformed primary.
    const canBackUpPrimary = raw !== undefined;
    const record = stickerPackRecordSchema.parse(source);
    if (
      new Set(record.stickers.map((item) => item.id)).size !==
        record.stickers.length ||
      record.stickers.some((item) => item.packId !== record.id)
    )
      throw Error("Invalid sticker membership");
    const { outputRoot, sourceRoot } = resolvePackPaths(rootPath);
    for (const sticker of record.stickers) {
      if (
        !isWithinDirectory(
          path.resolve(outputRoot, sticker.relativePath),
          outputRoot,
        ) ||
        (sticker.sourceRelativePath &&
          !isWithinDirectory(
            path.resolve(sourceRoot, sticker.sourceRelativePath),
            sourceRoot,
          ))
      )
        throw new Error("Invalid media location");
    }
    return { record, canBackUpPrimary };
  }

  async readPackRecordFromRoot(rootPath: string): Promise<StickerPackRecord> {
    return (await this.readPackRecordWithMeta(rootPath)).record;
  }

  async writePackRecord(rootPath: string, record: StickerPackRecord) {
    sortPackRecord(record);
    record.schemaVersion = 4;
    record.updatedAt = new Date(
      Math.max(Date.now(), (Date.parse(record.updatedAt) || 0) + 1),
    ).toISOString();
    await this.ensurePackDirectories(rootPath);
    const { packFilePath } = resolvePackPaths(rootPath);
    const tempFilePath = `${packFilePath}.${process.pid}.${randomUUID()}.tmp`;
    const backupFilePath = `${packFilePath}.bak`;
    const serialized = JSON.stringify(record, null, 2);
    const existingStamp = await fileStamp(packFilePath);
    if (existingStamp) {
      const cached = this.index.get(rootPath);
      const canBackUpPrimary =
        cached?.stamp === existingStamp
          ? cached.canBackUpPrimary
          : readJson(await fs.readFile(packFilePath, "utf8")) !== undefined;
      if (canBackUpPrimary) await fs.copyFile(packFilePath, backupFilePath);
    }
    let renamed = false;
    try {
      await fs.writeFile(tempFilePath, serialized);
      await fs.rename(tempFilePath, packFilePath);
      renamed = true;
      const nextStamp = (await fileStamp(packFilePath)) ?? undefined;
      this.setIndexEntry(rootPath, {
        pack: buildStickerPack(record, rootPath),
        record: structuredClone(record),
        stamp: nextStamp,
        canBackUpPrimary: true,
      });
      this.unreadable.delete(rootPath);
    } finally {
      if (!renamed) await fs.rm(tempFilePath, { force: true });
    }
  }

  async withPackMutationLock<T>(
    packKey: string,
    action: () => Promise<T>,
  ): Promise<T> {
    const previous = this.packMutationQueues.get(packKey) ?? Promise.resolve();
    const next = previous.then(action, action);
    this.packMutationQueues.set(packKey, next);
    try {
      return await next;
    } finally {
      if (this.packMutationQueues.get(packKey) === next)
        this.packMutationQueues.delete(packKey);
    }
  }

  private async readEntry(rootPath: string) {
    try {
      const stamp =
        (await fileStamp(resolvePackPaths(rootPath).packFilePath)) ?? undefined;
      const cached = this.index.get(rootPath);
      if (stamp && cached?.stamp === stamp) {
        return {
          record: cached.record,
          rootPath,
          pack: cached.pack,
        };
      }
      const { record, canBackUpPrimary } =
        await this.readPackRecordWithMeta(rootPath);
      const pack = buildStickerPack(record, rootPath);
      this.setIndexEntry(rootPath, { pack, record, stamp, canBackUpPrimary });
      this.unreadable.delete(rootPath);
      return { record, rootPath, pack };
    } catch (error) {
      this.deleteIndexEntry(rootPath);
      if (!this.unreadable.has(rootPath))
        console.warn("Cannot read pack. Files were left intact.", {
          rootPath,
          error,
        });
      this.unreadable.add(rootPath);
      return null;
    }
  }

  recoveryFolders() {
    return [...this.unreadable];
  }

  async archive(packId: string, accountId?: number) {
    return this.withPackMutationLock(packId, async () => {
      const { rootPath, record } = await this.readPackRecordById(packId);
      if (record.publication)
        throw Error(
          "Resume the interrupted upload or unlock the draft before deleting.",
        );
      const target = path.join(
        this.settingsService.getLibraryRoot(),
        accountId ? `telegram/drafts/${accountId}` : "trash",
      );
      await fs.mkdir(target, { recursive: true });
      const destination = path.join(
        target,
        accountId
          ? path.basename(rootPath)
          : `${path.basename(rootPath)}-${randomUUID()}`,
      );
      if (await pathExists(destination))
        throw Error(
          "An archived draft already exists. Both copies were retained.",
        );
      await fs.rename(rootPath, destination);
      this.deleteIndexEntry(rootPath);
    });
  }

  async restoreTelegramDrafts(accountId: number) {
    await this.ensureReady();
    const archive = path.join(
      this.settingsService.getLibraryRoot(),
      "telegram",
      "drafts",
      String(accountId),
    );
    if (!(await pathExists(archive))) return;
    for (const entry of await fs.readdir(archive, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const target = path.join(this.getPacksRoot(), entry.name);
      if (!(await pathExists(target)))
        await fs.rename(path.join(archive, entry.name), target);
    }
  }

  async deleteStickerFilesIfUnreferenced(
    record: StickerPackRecord,
    rootPath: string,
    relativePaths: string[],
  ) {
    const { outputRoot } = resolvePackPaths(rootPath);
    await Promise.all(
      relativePaths.map(async (relativePath) => {
        if (
          record.stickers.some(
            (sticker) => sticker.relativePath === relativePath,
          )
        )
          return;
        if (
          record.telegram?.thumbnailPath === path.join(outputRoot, relativePath)
        )
          return;
        await fs.rm(path.join(outputRoot, relativePath), { force: true });
      }),
    );
  }

  private async loadVerifiedRoot(
    rootPath: string | undefined,
    predicate: (pack: StickerPack) => boolean,
  ) {
    if (!rootPath) return null;
    const entry = await this.readEntry(rootPath);
    if (!entry || !predicate(entry.pack)) return null;
    return {
      record: structuredClone(entry.record),
      rootPath: entry.rootPath,
    };
  }

  private async findPack(
    rootHint: string | undefined,
    predicate: (pack: StickerPack) => boolean,
  ) {
    const direct = await this.loadVerifiedRoot(rootHint, predicate);
    if (direct) return direct;
    const match = (await this.listPacks()).find(predicate);
    return this.loadVerifiedRoot(match?.rootPath, predicate);
  }

  async readPackRecordById(packId: string) {
    const match = await this.findPack(
      this.idToRoot.get(packId),
      (pack) => pack.id === packId,
    );
    if (!match) throw new Error(`Pack not found: ${packId}`);
    return match;
  }

  findPackByTelegramStickerSetId(stickerSetId: string) {
    return this.findPack(
      this.telegramIdToRoot.get(stickerSetId),
      (pack) => pack.telegram?.stickerSetId === stickerSetId,
    );
  }

  private async scanPacks() {
    await this.ensureReady();
    let entries;
    try {
      entries = await fs.readdir(this.getPacksRoot(), {
        withFileTypes: true,
      });
    } catch {
      this.readyRoot = null;
      await this.ensureReady();
      entries = await fs.readdir(this.getPacksRoot(), {
        withFileTypes: true,
      });
    }
    const packsRoot = this.getPacksRoot();
    const roots = new Set<string>();
    for (const entry of entries) {
      if (entry.isDirectory()) roots.add(path.join(packsRoot, entry.name));
    }
    for (const root of [...this.index.keys()])
      if (!roots.has(root)) this.deleteIndexEntry(root);
    for (const root of [...this.unreadable])
      if (!roots.has(root)) this.unreadable.delete(root);

    const packs = await Promise.all(
      [...roots].map((root) => this.readEntry(root)),
    );
    return packs
      .filter((entry) => entry !== null)
      .sort((a, b) => a.pack.name.localeCompare(b.pack.name));
  }

  async listPacks() {
    const entries = await this.scanPacks();
    return structuredClone(entries.map(({ pack }) => pack));
  }

  async getTelegramPacksWithPendingEdits() {
    const pending = new Map<string, string>();
    for (const { record } of await this.scanPacks()) {
      if (!pending.has(record.id) && telegramPackHasPendingEdits(record))
        pending.set(record.id, record.name);
    }
    return Array.from(pending, ([packId, name]) => ({ packId, name }));
  }

  async getPack(packId: string, stickerIds?: ReadonlySet<string>) {
    const { record, rootPath } = await this.readPackRecordById(packId);
    if (!stickerIds) return this.verifiedPackDetails(record, rootPath);
    const stickers = await this.verifiedSelection(record, rootPath, stickerIds);
    return { pack: buildStickerPack(record, rootPath), stickers };
  }

  private async verifiedPackDetails(
    record: StickerPackRecord,
    rootPath: string,
  ) {
    const details = hydratePackDetails(record, rootPath);
    await this.verifyStickerFiles(details.stickers);
    return details;
  }

  async getConversionSelection(
    packId: string,
    stickerIds: ReadonlySet<string>,
    { returnSelectedOnly = false } = {},
  ) {
    const { record, rootPath } = await this.readPackRecordById(packId);
    const selected = await this.verifiedSelection(record, rootPath, stickerIds);
    if (!selected.length) {
      if (!returnSelectedOnly)
        return this.verifiedPackDetails(record, rootPath);
      return { pack: buildStickerPack(record, rootPath), stickers: selected };
    }
    return { pack: buildStickerPack(record, rootPath), selected };
  }

  async getPreviewStickers(packId: string, stickerIds: ReadonlySet<string>) {
    const { record, rootPath } = await this.readPackRecordById(packId);
    const stickers = await this.verifiedSelection(record, rootPath, stickerIds);
    return { revision: record.updatedAt, stickers };
  }

  private async verifiedSelection(
    record: StickerPackRecord,
    rootPath: string,
    stickerIds: ReadonlySet<string>,
  ) {
    const stickers = hydrateStickers(
      record.stickers.filter((item) => stickerIds.has(item.id)),
      rootPath,
    );
    await this.verifyStickerFiles(stickers);
    return stickers;
  }

  private async verifyStickerFiles(stickers: StickerItem[]) {
    const checks: Promise<void>[] = [];
    for (const item of stickers) {
      if (item.downloadState && item.downloadState !== "ready") continue;
      checks.push(
        (async () => {
          const stat = await fs.stat(item.absolutePath).catch(() => null);
          if (!stat?.isFile()) {
            item.downloadState = "missing";
            return;
          }
          if (!item.sha256 || item.sizeBytes !== stat.size) {
            item.downloadState = "failed";
            return;
          }
          if (item.telegram || item.sourceRelativePath) return;
          if (!(await hasWebmHeader(item.absolutePath).catch(() => false)))
            item.downloadState = "failed";
        })(),
      );
    }
    if (checks.length) await Promise.all(checks);
  }
}
