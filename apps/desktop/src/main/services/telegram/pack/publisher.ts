import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  telegramPublicationReceiptSchema,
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
  const file = path.join(
    details.pack.rootPath,
    `.publish-${accountId}-${shortName.toLowerCase()}.json`,
  );
  return { file, signature, prior: await readReceipt(file, signature) };
}

export async function publishLocalPack(
  options: TelegramPackMutationServiceOptions,
  { packId, title, shortName }: PublishLocalPackInput,
) {
  const { auth, emit, libraryService, syncService } = options;
  const { sessionUser } = await auth.requireConnectedState();
  if (!sessionUser) throw Error("A Telegram user session is required.");
  const details =
    options.review?.details ?? (await libraryService.getPack(packId));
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
  let creating = false;
  emit({ type: "publish_started", localPackId: packId });
  try {
    if (!receipt) {
      await client.checkStickerSetName(shortName);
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
    const remote = await syncService.getRemoteStickerSetOrThrow(receipt.id);
    verifyRemoteContents(details, remote, title, shortName);
    if (prior) options.review?.verifyRemote(remote);
    if (cover && !receipt.coverDone) {
      await options.review?.beforeWrite("cover");
      await client.setStickerSetThumbnail({
        shortName,
        thumbnailPath: cover.absolutePath,
        format: "video",
      });
      receipt.coverDone = true;
      await saveReceipt(file, receipt);
      await options.review?.confirmUpload();
    }
    emit({
      type: "publish_finished",
      localPackId: packId,
      packId,
      stickerSetId: receipt.id,
    });
  } catch (error) {
    const message = receipt
      ? `Telegram created ${shortName} (${receipt.id}). Retry the same upload to finish. ${describeTdlibError(error)}`
      : creating
        ? `Creation was not confirmed. Sync your Telegram packs and check ${shortName} before retrying. ${describeTdlibError(error)}`
        : describeTdlibError(error);
    emit({ type: "publish_failed", localPackId: packId, error: message });
    throw Error(message, { cause: error });
  }
}
