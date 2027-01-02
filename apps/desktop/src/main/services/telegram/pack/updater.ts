import {
  clearUploadMarker,
  compareProject,
  finishPublication,
  metadata,
  recoverUpload,
} from "./projectReview";
import {
  hashEmojiList,
  type UpdateTelegramPackInput,
  type StickerPackDetails,
} from "@sticker-smith/shared";
import { describeTdlibError } from "../auth/service";
import type { TelegramPackMutationServiceOptions } from "./mutationTypes";
import {
  getIconSticker,
  getPackStickers,
  assertRemoteBaseline,
  validateTelegramPackStickers,
  verifyRemoteContents,
} from "./updateStickers";
import { reorderRemoteStickers } from "./updateRemoteOrder";
import type { TelegramRemoteStickerSet } from "../tdlib/service";

export async function updateTelegramPack(
  options: TelegramPackMutationServiceOptions,
  { packId, review }: UpdateTelegramPackInput,
) {
  const { sessionUser } = await options.auth.requireConnectedState();
  const details =
    options.review?.details ??
    (await options.libraryService.getReviewManifest(packId));
  const { telegram } = details.pack;
  if (
    !sessionUser ||
    (telegram?.accountId && telegram.accountId !== sessionUser.id)
  )
    throw Error("Connect the Telegram account that owns this link.");
  if (telegram?.format !== "video")
    throw Error("Only video sticker sets can be updated.");
  const { stickerSetId } = telegram;
  options.emit({ type: "update_started", packId, stickerSetId });
  try {
    await validateTelegramPackStickers(
      details,
      details.pack.telegramTitle ?? details.pack.name,
    );
    const remote =
      await options.syncService.getRemoteStickerSetOrThrow(stickerSetId);
    await recoverUpload(options, details, remote);
    const current = compareProject(details, remote);
    if (
      review.revision !== current.revision ||
      review.fingerprint !== current.fingerprint ||
      current.rows.some((r) => r.conflict)
    )
      throw Error(
        "Telegram or the project changed. Review again before updating.",
      );
    assertRemoteBaseline(details, remote);
    options.review?.verifyRemote(remote);
    await applyUpdate(options, details, remote, sessionUser.id);
    options.emit({ type: "update_finished", packId, stickerSetId });
  } catch (error) {
    const message = describeTdlibError(error);
    await options.mirrorService
      .markPackSyncState(packId, "error", message)
      .catch(console.error);
    options.emit({
      type: "update_failed",
      packId,
      stickerSetId,
      error: message,
    });
    throw error;
  }
}

async function applyUpdate(
  options: TelegramPackMutationServiceOptions,
  details: StickerPackDetails,
  initial: TelegramRemoteStickerSet,
  accountId: number,
) {
  const { telegram } = details.pack;
  const name = details.pack.telegramTitle ?? details.pack.name;
  if (!telegram) throw Error("Missing Telegram metadata");
  const { shortName, stickerSetId } = initial;
  const {
    auth: { tdlibService: client },
    syncService,
    libraryService,
  } = options;
  const refresh = () => syncService.getRemoteStickerSetOrThrow(stickerSetId);
  const items = getPackStickers(details);
  let remote = initial;
  const checkpoint = async () => {
    const saved = await libraryService.checkpointTelegramUpdate(details);
    details.pack.updatedAt = saved.pack.updatedAt;
  };

  // An acknowledged addition must have a unique identity before the next write.
  for (const item of items) {
    const old = item.telegram;
    const current = remote.stickers.find((s) => s.stickerId === old?.stickerId);
    const emojis = item.emojiList;
    if (old && !current?.fileId)
      throw Error("Telegram sticker identity changed.");
    if (old && current?.fileId && old.baselineStickerHash === item.sha256) {
      if (hashEmojiList(current.emojiList) !== hashEmojiList(emojis)) {
        await options.review?.beforeWrite();
        await client.setStickerEmojis({
          stickerSetId,
          fileId: current.fileId,
          emojis,
        });
      }
      continue;
    }
    if (!item.sha256) throw Error("Missing upload hash.");
    telegram.inFlight = { id: item.id, hash: item.sha256, emojis };
    await checkpoint();
    if (current?.fileId) {
      await options.review?.beforeWrite("replace");
      await client.replaceStickerInSet({
        shortName,
        oldFileId: current.fileId,
        newStickerPath: item.absolutePath,
        emojis,
      });
    } else {
      await options.review?.beforeWrite("add");
      await client.addStickerToSet({
        shortName,
        stickerPath: item.absolutePath,
        emojis,
      });
    }
    const next = await refresh();
    const retained = new Set(
      remote.stickers.filter((s) => s !== current).map((s) => s.stickerId),
    );
    const changed = next.stickers.filter((s) => !retained.has(s.stickerId));
    const confirmed = changed[0];
    if (
      changed.length !== 1 ||
      !confirmed?.fileId ||
      next.stickers.length !== retained.size + 1 ||
      hashEmojiList(confirmed.emojiList) !== hashEmojiList(emojis) ||
      (current &&
        current.fileUniqueId === confirmed.fileUniqueId &&
        current.fileId === confirmed.fileId)
    ) {
      throw Error(
        "Could not confirm the uploaded file on Telegram. Check the set before retrying.",
      );
    }
    item.telegram = metadata(confirmed, item.sha256);
    delete telegram.inFlight;
    await checkpoint();
    await options.review?.confirmUpload();
    remote = next;
    assertRemoteBaseline(details, remote);
  }

  // Only explicit, verified removals are eligible. Missing remote items already succeeded.
  if (telegram.pendingRemovals?.length) {
    remote = await refresh();
    assertRemoteBaseline(details, remote);
    for (const deletion of telegram.pendingRemovals) {
      const item = remote.stickers.find(
        (s) => s.stickerId === deletion.stickerId,
      );
      if (item?.fileId) {
        await options.review?.beforeWrite();
        await client.removeStickerFromSet({
          stickerSetId,
          fileId: item.fileId,
        });
      }
    }
    remote = await refresh();
    assertRemoteBaseline(details, remote);
    if (remote.stickers.length !== items.length)
      throw Error("Telegram has not confirmed all removals.");
  }

  await reorderRemoteStickers(options, remote, items, checkpoint);
  if (name !== remote.title) {
    await options.review?.beforeWrite();
    await client.setStickerSetTitle({ shortName, title: name });
    telegram.baselineTitle = name;
    await checkpoint();
  }
  if (telegram.coverChanged) {
    const icon = getIconSticker(details);
    await options.review?.beforeWrite("cover");
    await client.setStickerSetThumbnail({
      shortName,
      thumbnailPath: icon?.absolutePath ?? null,
      format: icon ? "video" : null,
    });
    telegram.coverChanged = false;
    await checkpoint();
    await options.review?.confirmUpload();
  }
  const confirmed = await refresh();
  assertRemoteBaseline(details, confirmed);
  verifyRemoteContents(details, confirmed, name, shortName);
  finishPublication(details, confirmed, accountId);
  await libraryService.saveReviewedProject(details);
  if (!options.review)
    await clearUploadMarker(details.pack.rootPath, accountId, shortName);
}
