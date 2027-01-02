import { describeTdlibError } from "../auth/service";
import type { TelegramRemoteStickerSet } from "../tdlib/service";
import type { TelegramSyncServiceOptions } from "./types";

export async function runOwnedPackSync(
  options: TelegramSyncServiceOptions,
  syncRemoteStickerSet: (
    stickerSet: TelegramRemoteStickerSet,
  ) => Promise<string>,
) {
  const state = await options.auth.requireConnectedState();
  if (!state.sessionUser?.id)
    throw Error("Wait for the Telegram session before syncing.");
  await options.libraryService.restoreTelegramDrafts(state.sessionUser.id);
  options.emit({ type: "sync_started" });

  const stickerSets = await options.auth.tdlibService.getOwnedStickerSets();
  const packIds: string[] = [];
  const projects = stickerSets.length
    ? await options.libraryService.listPacks()
    : [];

  for (const stickerSet of stickerSets) {
    const pending = projects.find(
      (p) =>
        p.publication?.accountId === state.sessionUser?.id &&
        p.publication?.shortName.toLowerCase() ===
          stickerSet.shortName.toLowerCase(),
    );
    if (pending) {
      packIds.push(pending.id);
      continue;
    }
    try {
      packIds.push(await syncRemoteStickerSet(stickerSet));
    } catch (error) {
      await markOwnedPackSyncFailed(options, stickerSet, error);
    }
  }

  // A missing entry in a paginated response is no reason to delete a local pack.
  options.emit({ type: "sync_finished", packIds });
}

async function markOwnedPackSyncFailed(
  options: TelegramSyncServiceOptions,
  stickerSet: TelegramRemoteStickerSet,
  error: unknown,
) {
  const existing = await options.libraryService.findPackByTelegramStickerSetId(
    stickerSet.stickerSetId,
  );
  const message = describeTdlibError(error);

  if (existing) {
    await options.mirrorService.markPackSyncState(
      existing.record.id,
      "error",
      message,
    );
  }
  options.emit({
    type: "pack_sync_failed",
    packId: existing?.record.id ?? null,
    stickerSetId: stickerSet.stickerSetId,
    error: message,
  });
}
