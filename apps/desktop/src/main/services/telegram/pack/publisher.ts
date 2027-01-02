import {
  clearUploadMarker,
  finishPublication,
  uploadedMediaHash,
} from "./projectReview";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  telegramPublicationReceiptSchema,
  type PackRevisionInput,
  type PublishLocalPackInput,
  type StickerPackDetails,
} from "@sticker-smith/shared";
import { pathExists } from "../../../utils/fsUtils";
import { describeTdlibError } from "../auth/service";
import type { TelegramPackMutationServiceOptions } from "./mutationTypes";
import {
  getIconSticker,
  getPackStickers,
  validateTelegramPackStickers,
  verifyRemoteContents,
} from "./updateStickers";

async function readReceipt(file: string, signature: string) {
  if (!(await pathExists(file))) return null;
  const receipt = telegramPublicationReceiptSchema.parse(
    JSON.parse(await fs.readFile(file, "utf8")),
  );
  if (receipt.signature !== signature) {
    throw Error(
      "This name was previously published with different content. Sync the existing Telegram set before editing.",
    );
  }
  return receipt;
}

async function saveReceipt(
  file: string,
  receipt: ReturnType<typeof telegramPublicationReceiptSchema.parse>,
) {
  const temp = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temp, JSON.stringify(receipt));
  await fs.rename(temp, file);
}

function receiptPath(root: string, accountId: number, shortName: string) {
  return path.join(
    root,
    `.publish-${accountId}-${shortName.toLowerCase()}.json`,
  );
}

// A missing response is ambiguous. Release the checkpoint only when the
// original account has no matching set and Telegram confirms the name is free.
export async function unlockUnsentDraft(
  { auth, libraryService }: TelegramPackMutationServiceOptions,
  { packId, revision }: PackRevisionInput,
) {
  const details = await libraryService.getPack(packId, new Set());
  const { pack } = details;
  const pending = pack.publication;
  if (
    !pending ||
    pack.telegram ||
    pack.source !== "local" ||
    pack.updatedAt !== revision
  )
    throw Error("Upload status changed. Reopen this pack to review it.");
  const { sessionUser } = await auth.requireConnectedState();
  if (sessionUser?.id !== pending.accountId)
    throw Error(
      "Connect the same Telegram account used for the original upload.",
    );
  const { shortName, accountId } = pending;
  const receipt = await readReceipt(
    receiptPath(pack.rootPath, accountId, shortName),
    pending.signature,
  );
  if (
    receipt ||
    (await auth.tdlibService.getOwnedStickerSets()).some(
      (item) => item.shortName.toLowerCase() === shortName.toLowerCase(),
    )
  )
    throw Error(
      "Telegram already has this pack. Resume upload to verify the original link.",
    );
  await auth.tdlibService.checkStickerSetName(shortName);
  await libraryService.savePublication(details, undefined);
  await clearUploadMarker(pack.rootPath, accountId, shortName);
}

export async function publicationStatus(
  details: StickerPackDetails,
  accountId: number,
  title: string,
  shortName: string,
) {
  const items = getPackStickers(details);
  const cover = getIconSticker(details);
  const signature = createHash("sha256")
    .update(
      JSON.stringify([
        title,
        items.map((s) => [s.sha256, s.emojiList]),
        cover?.sha256,
      ]),
    )
    .digest("hex");
  const file = receiptPath(details.pack.rootPath, accountId, shortName);
  return { file, signature, prior: await readReceipt(file, signature) };
}

export async function publishLocalPack(
  options: TelegramPackMutationServiceOptions,
  { packId, title, shortName, revision }: PublishLocalPackInput,
) {
  const { auth, emit, libraryService, syncService } = options;
  const { sessionUser } = await auth.requireConnectedState();
  if (!sessionUser) throw Error("A Telegram user session is required.");
  const details =
    options.review?.details ?? (await libraryService.getReviewManifest(packId));
  if (revision && revision !== details.pack.updatedAt)
    throw Error("The draft changed. Review again.");
  const { publication, telegram } = details.pack;
  if (
    telegram &&
    (telegram.accountId !== sessionUser.id ||
      shortName !== telegram.shortName ||
      (!telegram.coverChanged && telegram.dirty))
  )
    throw Error(
      "This project already has a Telegram link. Review the update instead.",
    );
  if (details.pack.source !== "local")
    throw Error("Only local packs can be uploaded to Telegram.");
  const items = await validateTelegramPackStickers(details, title);
  const cover = getIconSticker(details);
  const { file, signature, prior } = await publicationStatus(
    details,
    sessionUser.id,
    title,
    shortName,
  );
  const client = auth.tdlibService;
  let receipt = prior;
  options.review?.verifyReceipt(receipt);
  if (
    publication &&
    (publication.accountId !== sessionUser.id ||
      publication.signature !== signature ||
      publication.shortName !== shortName)
  )
    throw Error(
      "Resume the original upload using the same account, link and content.",
    );
  if (telegram && (!receipt || receipt.id !== telegram.stickerSetId))
    throw Error("This project is already linked. Review the update instead.");
  let creating = false;
  emit({ type: "publish_started", localPackId: packId });
  try {
    let recovered;
    if (!receipt && publication) {
      const owned = await client.getOwnedStickerSets();
      const match = owned.find(
        (set) => set.shortName.toLowerCase() === shortName.toLowerCase(),
      );
      if (match) {
        // With no creation receipt, a matching link and emoji alone cannot
        // prove that the owned set contains the original videos in order.
        verifyRemoteContents(details, match, title, shortName);
        for (const [index, sticker] of match.stickers.entries()) {
          if (
            (await uploadedMediaHash(options, sticker)) !== items[index]?.sha256
          )
            throw Error(
              "Telegram media differs from the interrupted upload. The draft was kept.",
            );
        }
        recovered = match;
        receipt = { id: match.stickerSetId, signature, coverDone: !cover };
        await saveReceipt(file, receipt);
      }
    }
    if (!receipt) {
      await client.checkStickerSetName(shortName);
      if (!publication) {
        const saved = await libraryService.savePublication(details, {
          title,
          shortName,
          signature,
          accountId: sessionUser.id,
        });
        details.pack.updatedAt = saved.pack.updatedAt;
      }
      await options.review?.beforeWrite("create");
      creating = true;
      const id = await client.createNewStickerSet({
        title,
        shortName,
        stickers: items.map((item) => ({
          stickerPath: item.absolutePath,
          emojis: item.emojiList,
          format: "video",
        })),
      });
      receipt = { id, signature, coverDone: !cover };
      await saveReceipt(file, receipt);
      await options.review?.confirmUpload();
    }
    let remote =
      recovered ?? (await syncService.getRemoteStickerSetOrThrow(receipt.id));
    verifyRemoteContents(details, remote, title, shortName);
    if (prior) options.review?.verifyRemote(remote);
    const existing = await libraryService.findPackByTelegramStickerSetId(
      receipt.id,
    );
    if (existing && existing.record.id !== packId)
      throw Error("Open the existing linked project to review changes.");
    if (cover && !receipt.coverDone) {
      // Bind the verified identities before the separate cover request. A
      // restart can now review intervening phone edits against this baseline.
      if (!telegram) {
        finishPublication(details, remote, sessionUser.id);
        Object.assign(details.pack.telegram!, {
          dirty: true,
          coverChanged: true,
          syncState: "stale",
        });
        const linked = await libraryService.saveReviewedProject(details);
        details.pack.updatedAt = linked.pack.updatedAt;
      }
      await options.review?.beforeWrite("cover");
      await client.setStickerSetThumbnail({
        shortName,
        thumbnailPath: cover.absolutePath,
        format: "video",
      });
      remote = await syncService.getRemoteStickerSetOrThrow(receipt.id);
      verifyRemoteContents(details, remote, title, shortName);
      receipt.coverDone = true;
      await saveReceipt(file, receipt);
      await options.review?.confirmUpload();
    }
    finishPublication(details, remote, sessionUser.id);
    await libraryService.saveReviewedProject(details);
    if (!options.review)
      await clearUploadMarker(details.pack.rootPath, sessionUser.id, shortName);
    emit({
      type: "publish_finished",
      localPackId: packId,
      packId,
      stickerSetId: receipt.id,
    });
  } catch (error) {
    const message = receipt
      ? `Telegram created ${shortName} (${receipt.id}). Retry from this project to finish. ${describeTdlibError(error)}`
      : creating
        ? `Creation was not confirmed. Sync your Telegram packs and check ${shortName} before retrying. ${describeTdlibError(error)}`
        : describeTdlibError(error);
    emit({ type: "publish_failed", localPackId: packId, error: message });
    throw Error(message, { cause: error });
  }
}
