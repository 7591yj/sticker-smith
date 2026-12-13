import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import type {
  StickerPack,
  StickerPackDetails,
  StickerPackRecord,
} from "@sticker-smith/shared";
import { parseStoredPack } from "@sticker-smith/shared";

import type { SettingsService } from "../settingsService";
import { hasWebmHeader } from "../converter/webmHeader";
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
    ? record.stickers.find((sticker) => sticker.id === record.iconStickerId) ?? null
    : null;
}

function resolveThumbnailPath(record: StickerPackRecord, outputRoot: string): string | null {
  const iconSticker = findIconSticker(record);

  if (iconSticker) {
    return path.join(outputRoot, iconSticker.relativePath);
  }

  return record.source === "telegram" ? record.telegram?.thumbnailPath ?? null : null;
}

function resolveTelegramShortName(record: StickerPackRecord): string | null {
  return record.source === "telegram"
    ? record.telegram?.shortName ?? null
    : record.telegramShortName ?? null;
}

function buildStickerPack(record: StickerPackRecord, rootPath: string): StickerPack {
  const { outputRoot } = resolvePackPaths(rootPath);

  return {
    id: record.id,
    source: record.source,
    name: record.name,
    slug: record.slug,
    rootPath,
    iconStickerId: record.iconStickerId,
    thumbnailPath: resolveThumbnailPath(record, outputRoot),
    telegramShortName: resolveTelegramShortName(record),
    telegram: record.telegram,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function hydratePackDetails(
  record: StickerPackRecord,
  rootPath: string,
): StickerPackDetails {
  const { outputRoot } = resolvePackPaths(rootPath);
  return {
    pack: buildStickerPack(record, rootPath),
    stickers: record.stickers.map((sticker) => ({
      ...sticker,
      absolutePath: path.join(outputRoot, sticker.relativePath),
    })),
  };
}

export class PackRepository {
  // A folder is the stable key. IDs and Telegram links can change on disk.
  private readonly index = new Map<
    string,
    { pack: StickerPack; stamp?: string }
  >();
  private readonly unreadable = new Set<string>();
  private readonly packMutationQueues = new Map<string, Promise<unknown>>();

  constructor(private readonly settingsService: SettingsService) {}

  async ensureReady() {
    await this.settingsService.ensureLibrary();
  }

  getPacksRoot() {
    return path.join(this.settingsService.getLibraryRoot(), "packs");
  }

  async ensurePackDirectories(rootPath: string) {
    const { outputRoot } = resolvePackPaths(rootPath);
    await fs.mkdir(outputRoot, { recursive: true });
  }

  async readPackRecordFromRoot(rootPath: string): Promise<StickerPackRecord> {
    const { packFilePath } = resolvePackPaths(rootPath);
    const backupFilePath = `${packFilePath}.bak`;
    const raw = readJson(await fs.readFile(packFilePath, "utf8"));
    const record = parseStoredPack(
      raw === undefined
        ? JSON.parse(await fs.readFile(backupFilePath, "utf8"))
        : raw,
    );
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
    return record;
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
    if (await pathExists(packFilePath)) {
      const old = await fs.readFile(packFilePath, "utf8");
      const previous = readJson(old);
      if (
        previous &&
        typeof previous === "object" &&
        "schemaVersion" in previous &&
        previous.schemaVersion === 3
      ) {
        // A failed migration can leave the original backup in place.
        const backup = `${packFilePath}.v3`;
        if (!(await pathExists(backup)))
          await fs.copyFile(packFilePath, backup, fs.constants.COPYFILE_EXCL);
        else if ((await fs.readFile(backup, "utf8")) !== old)
          throw Error("A different beta backup already exists.");
      }
      if (previous !== undefined)
        await fs.copyFile(packFilePath, backupFilePath);
    }
    try {
      await fs.writeFile(tempFilePath, serialized);
      await fs.rename(tempFilePath, packFilePath);
      this.index.set(rootPath, { pack: buildStickerPack(record, rootPath) });
      this.unreadable.delete(rootPath);
    } finally {
      await fs.rm(tempFilePath, { force: true });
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

  private async readEntry(rootPath: string, stamp?: string) {
    try {
      const record = await this.readPackRecordFromRoot(rootPath);
      const pack = buildStickerPack(record, rootPath);
      this.index.set(rootPath, { pack, stamp });
      this.unreadable.delete(rootPath);
      return { record, rootPath, pack };
    } catch (error) {
      this.index.delete(rootPath);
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
      const { rootPath } = await this.readPackRecordById(packId);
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
      this.index.delete(rootPath);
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

  private async findPack(predicate: (pack: StickerPack) => boolean) {
    // A cached summary locates a pack. Always re-read and verify the ID for edits.
    const load = async (pack?: StickerPack) => {
      if (!pack) return null;
      const entry = await this.readEntry(pack.rootPath);
      if (!entry || !predicate(entry.pack)) return null;
      return { record: entry.record, rootPath: entry.rootPath };
    };
    const cached = [...this.index.values()].find((entry) =>
      predicate(entry.pack),
    );
    return (
      (await load(cached?.pack)) ??
      load((await this.listPacks()).find(predicate))
    );
  }

  async readPackRecordById(packId: string) {
    const match = await this.findPack((pack) => pack.id === packId);
    if (!match) throw new Error(`Pack not found: ${packId}`);
    return match;
  }

  findPackByTelegramStickerSetId(stickerSetId: string) {
    return this.findPack(
      (pack) => pack.telegram?.stickerSetId === stickerSetId,
    );
  }

  async listPacks() {
    await this.ensureReady();
    const entries = await fs.readdir(this.getPacksRoot(), {
      withFileTypes: true,
    });
    const roots = new Set(
      entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(this.getPacksRoot(), entry.name)),
    );
    for (const root of this.index.keys())
      if (!roots.has(root)) this.index.delete(root);
    for (const root of this.unreadable)
      if (!roots.has(root)) this.unreadable.delete(root);

    const packs = await Promise.all(
      [...roots].map(async (root) => {
        const stat = await fs
          .stat(resolvePackPaths(root).packFilePath)
          .catch(() => null);
        const stamp = stat && `${stat.ino}:${stat.ctimeMs}:${stat.size}`;
        const cached = this.index.get(root);
        if (stamp && cached?.stamp === stamp) return cached.pack;
        return (await this.readEntry(root, stamp ?? undefined))?.pack;
      }),
    );
    return packs
      .filter((pack) => pack !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async getPack(packId: string): Promise<StickerPackDetails> {
    const { record, rootPath } = await this.readPackRecordById(packId);
    const details = hydratePackDetails(record, rootPath);
    await Promise.all(
      details.stickers.map(async (item) => {
        if (item.downloadState && item.downloadState !== "ready") return;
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
      }),
    );
    return details;
  }
}
