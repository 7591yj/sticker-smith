import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ReleaseReview, StickerPackDetails } from "@sticker-smith/shared";
import type { TelegramRemoteStickerSet } from "../tdlib/types";
import type { TelegramPackMutationServiceOptions } from "./mutationTypes";
import { compareProject } from "./projectReview";
import { publicationStatus, publishLocalPack } from "./publisher";
import { updateTelegramPack } from "./updater";
import {
  assertRemoteBaseline,
  getIconSticker,
  getPackStickers,
  validateTelegramPackStickers,
  verifyRemoteContents,
} from "./updateStickers";

export function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function remoteFingerprint(remote?: TelegramRemoteStickerSet) {
  if (!remote) return null;
  return fingerprint([
    remote.stickerSetId,
    remote.shortName,
    remote.title,
    remote.format,
    remote.thumbnailStickerId,
    remote.thumbnailFile?.fileUniqueId || remote.thumbnailFile?.fileId,
    remote.stickers.map((s) => [
      s.stickerId,
      s.fileUniqueId || s.fileId,
      s.emojiList,
    ]),
  ]);
}

function uploadMarker(root: string, userId: number, shortName: string) {
  return path.join(
    root,
    `.review-${userId}-${shortName.toLowerCase()}.pending`,
  );
}

async function account({ auth }: TelegramPackMutationServiceOptions) {
  const { sessionUser } = await auth.requireConnectedState();
  if (
    !sessionUser ||
    (await auth.tdlibService.getSessionUser())?.id !== sessionUser.id
  )
    throw Error("Connect your Telegram account to review this release.");
  return sessionUser;
}

export async function inspectRelease(
  options: TelegramPackMutationServiceOptions,
  details: StickerPackDetails,
  shortName: string,
) {
  const user = await account(options);
  const { telegram, publication } = details.pack;
  const name = details.pack.telegramTitle ?? details.pack.name;
  if (telegram?.accountId && telegram.accountId !== user.id)
    throw Error("Connect the Telegram account that owns this link.");
  const marker = uploadMarker(details.pack.rootPath, user.id, shortName);
  const pending = await fs.stat(marker).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (pending)
    throw Error(
      "An upload was not confirmed. Check Telegram and the .pending receipt before retrying.",
    );
  await validateTelegramPackStickers(details, name);
  const prior = !telegram
    ? (await publicationStatus(details, user.id, name, shortName)).prior
    : null;
  const setId = prior?.id ?? telegram?.stickerSetId;
  const remote = setId
    ? await options.syncService.getRemoteStickerSetOrThrow(setId)
    : undefined;
  if (
    publication &&
    (!prior ||
      publication.accountId !== user.id ||
      publication.shortName !== shortName)
  )
    throw Error(
      "Resume the interrupted upload in Sticker Smith before preparing another release.",
    );
  if (telegram) {
    if (!remote || remote.shortName !== shortName)
      throw Error("Missing Telegram destination.");
    assertRemoteBaseline(details, remote);
  } else if (remote) {
    verifyRemoteContents(details, remote, name, shortName);
  } else {
    await options.auth.tdlibService.checkStickerSetName(shortName);
  }

  const projectReview =
    telegram && remote ? compareProject(details, remote) : undefined;
  if (projectReview?.rows.some((row) => row.conflict) || telegram?.inFlight)
    throw Error(
      "Review changes in Sticker Smith before preparing another release.",
    );
  const cover = getIconSticker(details);
  const changeCover = telegram
    ? telegram.coverChanged
    : !prior?.coverDone && cover;
  const before = (item: TelegramRemoteStickerSet["stickers"][number]) => ({
    id: item.stickerId,
    position: item.position + 1,
    emojis: item.emojiList,
  });
  const removals = new Set(telegram?.pendingRemovals?.map((s) => s.stickerId));
  const view: ReleaseReview = {
    reviewId: randomUUID(),
    account: `${user.displayName} (${user.id})`,
    operation: prior ? "Resume" : telegram ? "Update" : "Create",
    setId,
    previousTitle: remote?.title,
    cover: changeCover
      ? cover
        ? "Set"
        : "Remove"
      : remote
        ? "Keep"
        : "Default",
    coverPath: changeCover ? cover?.absolutePath : undefined,
    coverHash: changeCover ? (cover?.sha256 ?? undefined) : undefined,
    removals:
      remote?.stickers.filter((s) => removals.has(s.stickerId)).map(before) ??
      [],
    stickers: getPackStickers(details).map((item, index) => {
      const existing = prior
        ? remote?.stickers[index]
        : remote?.stickers.find(
            (s) => s.stickerId === item.telegram?.stickerId,
          );
      return {
        path: item.absolutePath,
        hash: item.sha256!,
        emojis: item.emojiList,
        action: !existing
          ? "Add"
          : !prior && item.telegram?.baselineStickerHash !== item.sha256
            ? "Replace"
            : "Keep",
        before: existing && before(existing),
      };
    }),
  };
  return {
    view,
    userId: user.id,
    remote: remoteFingerprint(remote),
    projectReview: projectReview && {
      revision: projectReview.revision,
      fingerprint: projectReview.fingerprint,
    },
    prior,
    draft: fingerprint(details),
    shortName,
  };
}

export type InspectedRelease = Awaited<ReturnType<typeof inspectRelease>>;

export async function sendReviewedRelease(
  options: TelegramPackMutationServiceOptions,
  packId: string,
  approved: InspectedRelease,
  checkAccess: () => void,
) {
  const details = await options.libraryService.getPack(packId);
  if (fingerprint(details) !== approved.draft)
    throw Error("Draft changed. Prepare a new plan.");
  // A previously removed sticker may reappear between Telegram reads.
  // Treat it as remote drift unless its removal was explicitly displayed.
  const telegram = details.pack.telegram;
  if (telegram?.pendingRemovals) {
    const approvedIds = new Set(approved.view.removals.map((item) => item.id));
    telegram.pendingRemovals = telegram.pendingRemovals.filter((item) =>
      approvedIds.has(item.stickerId),
    );
  }
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "sticker-release-"),
  );
  try {
    // The existing publisher validates these private copies against the reviewed
    // hashes. Later conversions or edits cannot change the paths TDLib reads.
    for (const item of details.stickers) {
      const target = path.join(directory, randomUUID() + ".webm");
      await fs.copyFile(item.absolutePath, target);
      item.absolutePath = target;
    }
    const marker = uploadMarker(
      details.pack.rootPath,
      approved.userId,
      approved.shortName,
    );
    const review = {
      details,
      verifyReceipt(prior) {
        if (
          prior?.id !== approved.prior?.id ||
          prior?.coverDone !== approved.prior?.coverDone
        )
          throw Error("Publication status changed. Review again.");
      },
      verifyRemote(remote) {
        if (remoteFingerprint(remote) !== approved.remote)
          throw Error("Telegram changed. Review again.");
      },
      confirmUpload: () => fs.unlink(marker),
      async beforeWrite(upload) {
        if ((await account(options)).id !== approved.userId)
          throw Error("Telegram account changed. Review again.");
        const current = await options.libraryService.getPack(packId);
        if (current.pack.updatedAt !== details.pack.updatedAt)
          throw Error("Draft changed. Review again.");
        checkAccess();
        // A crash between a send and its checkpoint has an unknown outcome.
        // Never infer failure from a timeout or a stale Telegram read.
        if (upload) {
          await fs.writeFile(
            marker,
            JSON.stringify({ reviewId: approved.view.reviewId, upload }),
            {
              flag: "wx",
              mode: 0o600,
              flush: true,
            },
          );
          try {
            checkAccess();
          } catch (error) {
            await fs.unlink(marker);
            throw error;
          }
        }
      },
    } satisfies NonNullable<TelegramPackMutationServiceOptions["review"]>;
    if ((await account(options)).id !== approved.userId)
      throw Error("Telegram account changed. Review again.");
    checkAccess();
    if (!approved.projectReview) {
      await publishLocalPack(
        { ...options, review },
        {
          packId,
          title: details.pack.telegramTitle ?? details.pack.name,
          shortName: approved.shortName,
        },
      );
    } else {
      await updateTelegramPack(
        { ...options, review },
        { packId, review: approved.projectReview },
      );
    }
  } finally {
    await fs
      .rm(directory, { recursive: true, force: true })
      .catch(console.error);
  }
}
