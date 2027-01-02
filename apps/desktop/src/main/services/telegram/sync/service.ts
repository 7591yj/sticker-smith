import { compareProject } from "../pack/projectReview";
import { hydratePackDetails } from "../../pack/repository";
import type {
  TelegramRemoteStickerSet,
  TelegramTdlibService,
} from "../tdlib/service";
import { telegramPackHasPendingEdits } from "../../library/helpers";
import { describeUnsupportedStickerSet } from "../auth/service";
import { supportsTelegramMirrorEditing } from "../mirror/support";
import { TelegramPackMediaDownloader } from "./mediaDownloader";
import { runOwnedPackSync } from "./ownedPackSync";
import type { ActiveDownloadMap, TelegramSyncServiceOptions } from "./types";
import {
  hasAccessibleLocalFile,
  hasRemoteThumbnail,
  inferStickerSetThumbnailExtension,
  resolveStickerSetThumbnailPath,
} from "./thumbnailUtils";

export type { TelegramSyncServiceOptions } from "./types";

export class TelegramSyncService {
  private readonly activeDownloads: ActiveDownloadMap = new Map();
  private readonly mediaDownloader: TelegramPackMediaDownloader;

  constructor(private readonly options: TelegramSyncServiceOptions) {
    this.mediaDownloader = new TelegramPackMediaDownloader(
      options,
      this.activeDownloads,
      this.getRemoteStickerSetOrThrow.bind(this),
    );
  }

  attachToTdlib(tdlibService: TelegramTdlibService) {
    tdlibService.subscribe({
      onAuthStateChanged: () => undefined,
      onFileDownloadProgress: (progress) => {
        const mapped = this.activeDownloads.get(progress.numericFileId);
        if (!mapped) return;

        this.options.emit({
          type: "file_download_progress",
          packId: mapped.packId,
          stickerId: mapped.stickerId,
          stickerSetId: mapped.stickerSetId,
          downloadedSize: progress.downloadedSize,
          totalSize: progress.totalSize,
        });
      },
      onRuntimeError: () => undefined,
    });
  }

  async getRemoteStickerSetOrThrow(stickerSetId: string) {
    const remoteSet =
      await this.options.auth.tdlibService.getStickerSet(stickerSetId);
    if (remoteSet.stickerSetId !== stickerSetId || !remoteSet.stickers.length) {
      throw new Error(`Unable to load Telegram sticker set ${stickerSetId}.`);
    }
    return remoteSet;
  }

  async syncRemoteStickerSet(
    stickerSet: TelegramRemoteStickerSet,
    options: {
      publishedFromLocalPackId?: string | null;
      expectedRevision?: string;
    } = {},
  ) {
    const mirrorContext = await this.resolveMirrorContext(stickerSet, options);

    if (mirrorContext.skipId) return mirrorContext.skipId;
    if (!supportsTelegramMirrorEditing(stickerSet.format)) {
      return this.syncUnsupportedStickerSet(
        stickerSet,
        mirrorContext.publishedFromLocalPackId,
      );
    }

    return this.syncEditableStickerSet(stickerSet, mirrorContext);
  }

  syncOwnedPacks() {
    return runOwnedPackSync(this.options, this.syncRemoteStickerSet.bind(this));
  }

  async downloadPackMedia(input: { packId: string; force?: boolean }) {
    return this.mediaDownloader.downloadPackMedia(input);
  }

  private async resolveMirrorContext(
    stickerSet: TelegramRemoteStickerSet,
    options: {
      publishedFromLocalPackId?: string | null;
      expectedRevision?: string;
    },
  ) {
    const existingMirror =
      await this.options.libraryService.findPackByTelegramStickerSetId(
        stickerSet.stickerSetId,
      );

    if (
      existingMirror?.record.telegram?.format === "video" &&
      !options.expectedRevision
    ) {
      const { record, rootPath } = existingMirror;
      const tg = record.telegram!;
      const changed = compareProject(
        hydratePackDetails(record, rootPath),
        stickerSet,
      ).rows.some(
        (row) => row.conflict || (row.key === "cover" && !tg.coverChanged),
      );
      if (changed !== !!tg.remoteChanged || tg.syncState === "syncing") {
        await this.options.libraryService.noteTelegramChanges(
          record.id,
          record.updatedAt,
          changed,
        );
        this.emitPackSyncCompleted(record.id, stickerSet.stickerSetId);
      }
    }

    return {
      skipId:
        !options.expectedRevision &&
        existingMirror &&
        (existingMirror.record.telegram?.format === "video" ||
          telegramPackHasPendingEdits(existingMirror.record))
          ? existingMirror.record.id
          : null,
      expectedRevision: options.expectedRevision,
      existingThumbnailPath:
        existingMirror?.record.telegram?.thumbnailPath ?? null,
      publishedFromLocalPackId:
        options.publishedFromLocalPackId ??
        existingMirror?.record.telegram?.publishedFromLocalPackId ??
        null,
    };
  }

  private async syncUnsupportedStickerSet(
    stickerSet: TelegramRemoteStickerSet,
    publishedFromLocalPackId: string | null,
  ) {
    const error = describeUnsupportedStickerSet(stickerSet);
    const { record } = await this.options.mirrorService.upsertStickerSet({
      stickerSet,
      thumbnailPath: null,
      hasThumbnail: false,
      thumbnailExtension: null,
      publishedFromLocalPackId,
      syncState: "unsupported",
      lastSyncError: error,
      includeStickers: false,
    });
    if (
      record.telegram?.syncState !== "unsupported" ||
      record.telegram.lastSyncError !== error
    ) {
      await this.options.mirrorService.markPackSyncState(
        record.id,
        "unsupported",
        error,
      );
    }
    this.emitPackSyncCompleted(record.id, stickerSet.stickerSetId);
    return record.id;
  }

  private async syncEditableStickerSet(
    stickerSet: TelegramRemoteStickerSet,
    context: {
      expectedRevision?: string;
      existingThumbnailPath: string | null;
      publishedFromLocalPackId: string | null;
    },
  ) {
    const thumbnailPath = await resolveStickerSetThumbnailPath(
      this.options,
      stickerSet,
      {
        allowDownload:
          Boolean(context.expectedRevision) ||
          !(await hasAccessibleLocalFile(context.existingThumbnailPath)),
      },
    );
    const details = await this.options.mirrorService.upsertStickerSet({
      stickerSet,
      expectedRevision: context.expectedRevision,
      thumbnailPath,
      hasThumbnail: hasRemoteThumbnail(stickerSet),
      thumbnailExtension: inferStickerSetThumbnailExtension(stickerSet),
      publishedFromLocalPackId: context.publishedFromLocalPackId,
      syncState: "syncing",
      lastSyncError: null,
    });

    if (telegramPackHasPendingEdits(details.record)) return details.record.id;
    this.options.emit({
      type: "pack_sync_started",
      packId: details.record.id,
      stickerSetId: stickerSet.stickerSetId,
    });
    if (
      details.record.stickers.some(
        (sticker) => sticker.downloadState !== "ready",
      )
    )
      await this.mediaDownloader.downloadPackMedia({
        packId: details.record.id,
        remoteSet: stickerSet,
      });
    await this.options.mirrorService.markPackSyncState(
      details.record.id,
      "idle",
      null,
    );
    this.emitPackSyncCompleted(details.record.id, stickerSet.stickerSetId);

    return details.record.id;
  }

  private emitPackSyncCompleted(packId: string, stickerSetId: string) {
    this.options.emit({
      type: "pack_sync_completed",
      packId,
      stickerSetId,
    });
  }
}
