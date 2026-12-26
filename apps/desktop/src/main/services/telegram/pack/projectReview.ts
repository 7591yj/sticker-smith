import { sha256ForFile } from "../../../utils/fsUtils";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  hashEmojiList,
  type ResolveReviewInput,
  type ReviewRow,
  type StickerPackDetails,
  type TelegramStickerMetadata,
} from "@sticker-smith/shared";
import { nowIso } from "../../../utils/timeUtils";
import { resolveBackendCommand } from "../../converter/backendResolver";
import { validateOutputWithHash } from "../../converter/validate";
import type {
  TelegramRemoteSticker,
  TelegramRemoteStickerSet,
} from "../tdlib/service";
import type { TelegramPackMutationServiceOptions } from "./mutationTypes";
import { getIconSticker, getPackStickers } from "./updateStickers";

export function uploadMarker(root: string, userId: number, shortName: string) {
  return path.join(
    root,
    `.review-${userId}-${shortName.toLowerCase()}.pending`,
  );
}

// An interrupted agent write also blocks later agent plans. Clear it only
// after desktop recovery has verified and committed the result for this link.
export function clearUploadMarker(
  root: string,
  userId: number,
  shortName: string,
) {
  return fs.rm(uploadMarker(root, userId, shortName), { force: true });
}

export function coverIdentity(remote: TelegramRemoteStickerSet) {
  return (
    remote.thumbnailFile?.fileUniqueId ??
    remote.thumbnailStickerId ??
    remote.thumbnailFile?.fileId ??
    null
  );
}

export function metadata(remote: TelegramRemoteSticker, hash: string | null) {
  const { stickerId, fileId, fileUniqueId, position, emojiList } = remote;
  return {
    stickerId,
    fileId,
    fileUniqueId,
    position,
    baselineStickerHash: hash,
    baselineEmojiHash: hashEmojiList(emojiList),
    baselineEmojis: emojiList,
  };
}

export function finishPublication(
  details: StickerPackDetails,
  remote: TelegramRemoteStickerSet,
  accountId: number,
) {
  const { pack } = details;
  const now = nowIso();
  pack.telegramTitle = remote.title === pack.name ? undefined : remote.title;
  pack.telegram = {
    ...pack.telegram,
    accountId,
    remoteChanged: false,
    inFlight: undefined,
    stickerSetId: remote.stickerSetId,
    shortName: remote.shortName,
    title: remote.title,
    baselineTitle: remote.title,
    baselineCover: coverIdentity(remote),
    format: remote.format,
    syncState: "idle",
    dirty: false,
    coverChanged: false,
    lastSyncedAt: now,
    lastPublishedAt: now,
    lastSyncError: null,
    publishedFromLocalPackId: pack.source === "local" ? pack.id : null,
    pendingRemovals: [],
  };
  getPackStickers(details).forEach((item, i) => {
    item.telegram = metadata(remote.stickers[i]!, item.sha256);
  });
}

function sameFile(old: TelegramStickerMetadata, live: TelegramRemoteSticker) {
  return old.fileUniqueId
    ? old.fileUniqueId === live.fileUniqueId
    : old.fileId === live.fileId;
}

export function compareProject(
  details: StickerPackDetails,
  remote: TelegramRemoteStickerSet,
) {
  const { pack } = details;
  const tg = pack.telegram;
  if (
    !tg ||
    remote.stickerSetId !== tg.stickerSetId ||
    remote.shortName !== tg.shortName ||
    remote.format !== "video"
  )
    throw Error(
      "The linked Telegram set changed identity or format. No changes were sent.",
    );
  const items = getPackStickers(details);
  const known = [
    ...items.flatMap((s) => (s.telegram ? [s.telegram] : [])),
    ...(tg.pendingRemovals ?? []),
  ];
  const byId = new Map(known.map((s) => [s.stickerId, s]));
  const live = new Map(remote.stickers.map((s) => [s.stickerId, s]));
  if (
    byId.size !== known.length ||
    live.size !== remote.stickers.length ||
    remote.stickers.some((s) => !s.fileId || !s.stickerId)
  )
    throw Error(
      "Telegram did not return distinct sticker identities. Check the pack before retrying.",
    );
  const rows: ReviewRow[] = [];
  const title = pack.telegramTitle ?? pack.name;
  const baseline = tg.baselineTitle ?? tg.title;
  rows.push({
    key: "title",
    label: "Telegram title",
    source: title,
    verified: baseline,
    live: remote.title,
    changed: title !== remote.title,
    conflict: remote.title !== baseline && remote.title !== title,
  });
  const cover = coverIdentity(remote);
  const changedCover =
    tg.baselineCover !== undefined && cover !== tg.baselineCover;
  if (tg.coverChanged || changedCover)
    rows.push({
      key: "cover",
      label: "Cover",
      source: tg.coverChanged
        ? getIconSticker(details)
          ? "New cover"
          : "Remove cover"
        : getIconSticker(details)
          ? "Use project cover"
          : "Keep Telegram cover",
      verified: tg.baselineCover ? "Custom cover" : "Default",
      live: changedCover ? (cover ? "Changed cover" : "Default") : "Unchanged",
      conflict: changedCover && !!(tg.coverChanged || getIconSticker(details)),
      changed: !!tg.coverChanged || changedCover,
    });
  const present = items.flatMap((i) =>
    i.telegram && live.has(i.telegram.stickerId) ? [i.telegram] : [],
  );
  const positions = new Map(present.map((s, i) => [s.stickerId, i]));
  const liveOrder = remote.stickers.filter((s) => positions.has(s.stickerId));
  const order = (list: typeof present | typeof liveOrder) =>
    list.map((s) => (byId.get(s.stickerId)?.position ?? 0) + 1).join(", ");
  const original = order([...present].sort((a, b) => a.position - b.position));
  if (order(present) !== original || order(liveOrder) !== original)
    rows.push({
      key: "order",
      label: "Order by previous number",
      source: order(present),
      verified: original,
      live: order(liveOrder),
      changed: order(liveOrder) !== order(present),
      conflict:
        order(liveOrder) !== original && order(liveOrder) !== order(present),
    });
  for (const [i, item] of items.entries()) {
    const old = item.telegram;
    const current = old && live.get(old.stickerId);
    const fileChanged = old && current && !sameFile(old, current);
    const mediaEdit = old && old.baselineStickerHash !== item.sha256;
    const changedTags =
      current &&
      hashEmojiList(current.emojiList) !== hashEmojiList(item.emojiList);
    const tagsMoved =
      current && hashEmojiList(current.emojiList) !== old?.baselineEmojiHash;
    rows.push({
      key: old ? "item:" + old.stickerId : "add:" + item.id,
      label: `#${i + 1} ${item.originalFileName ?? item.relativePath}`,
      preview: item.absolutePath,
      source: [
        !old ? "Add" : mediaEdit ? "Replace video" : "",
        item.emojiList.join(" ") || "Needs emoji",
      ]
        .filter(Boolean)
        .join(" "),
      verified: old
        ? `#${old.position + 1} ${old.baselineEmojis?.join(" ") ?? (tagsMoved ? "Earlier emoji" : (current?.emojiList.join(" ") ?? ""))}`
        : "New",
      live: current
        ? `${fileChanged ? "New video " : ""}#${current.position + 1} ${current.emojiList.join(" ")}`
        : old
          ? "Removed"
          : "—",
      changed: !!(!current || mediaEdit || fileChanged || changedTags),
      conflict: !!(
        old &&
        (!current || fileChanged || (tagsMoved && changedTags))
      ),
    });
  }
  for (const old of tg.pendingRemovals ?? []) {
    const current = live.get(old.stickerId);
    rows.push({
      key: "remove:" + old.stickerId,
      label: `Remove #${old.position + 1}`,
      source: "Remove",
      verified: old.baselineEmojis?.join(" ") ?? "In pack",
      live: current?.emojiList.join(" ") ?? "Removed",
      changed: !!current,
      conflict:
        !!current &&
        (!sameFile(old, current) ||
          hashEmojiList(current.emojiList) !== old.baselineEmojiHash),
    });
  }
  for (const item of remote.stickers)
    if (!byId.has(item.stickerId)) {
      rows.push({
        key: "new:" + item.stickerId,
        label: `Telegram addition #${item.position + 1}`,
        source: "Remove from Telegram",
        verified: "—",
        live: item.emojiList.join(" "),
        changed: true,
        conflict: true,
      });
    }
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        remote.stickerSetId,
        remote.shortName,
        remote.title,
        cover,
        remote.stickers.map((i) => [
          i.stickerId,
          i.fileUniqueId ?? i.fileId,
          i.emojiList,
        ]),
      ]),
    )
    .digest("hex");
  return { revision: pack.updatedAt, fingerprint, rows };
}

export async function uploadedMediaHash(
  options: TelegramPackMutationServiceOptions,
  sticker: TelegramRemoteSticker,
) {
  const file = await options.auth.tdlibService.downloadFile(
    sticker.numericFileId,
  );
  if (
    !file.localPath ||
    (sticker.fileUniqueId && file.fileUniqueId !== sticker.fileUniqueId)
  )
    throw Error("Could not verify Telegram media. The draft was kept.");
  const hash = await sha256ForFile(file.localPath);
  if (!hash) throw Error("Could not read Telegram media. The draft was kept.");
  return hash;
}

// If Telegram accepted a file but the reply was lost, match only the exact
// in-flight upload. An unrelated identical local file must remain independent.
export async function recoverUpload(
  options: TelegramPackMutationServiceOptions,
  details: StickerPackDetails,
  remote: TelegramRemoteStickerSet,
) {
  const tg = details.pack.telegram;
  const pending = tg?.inFlight;
  if (!pending) return;
  const item = details.stickers.find((s) => s.id === pending.id);
  if (!item) return;
  const old = item.telegram;
  if (
    old &&
    remote.stickers.some(
      (s) => s.stickerId === old.stickerId && sameFile(old, s),
    )
  )
    return;
  const known = new Set([
    ...details.stickers.map((s) => s.telegram?.stickerId),
    ...(tg.pendingRemovals ?? []).map((s) => s.stickerId),
  ]);
  const additions = remote.stickers.filter(
    (s) => !known.has(s.stickerId) || s.stickerId === old?.stickerId,
  );
  let candidate: TelegramRemoteSticker | undefined;
  for (const addition of additions) {
    if ((await uploadedMediaHash(options, addition)) !== pending.hash) continue;
    if (candidate)
      throw Error(
        "Multiple Telegram stickers match the interrupted upload. Check the pack before retrying.",
      );
    candidate = addition;
  }
  if (!candidate) return;
  item.telegram = metadata(
    { ...candidate, emojiList: pending.emojis },
    pending.hash,
  );
  delete tg.inFlight;
}

export async function loadReview(
  options: TelegramPackMutationServiceOptions,
  packId: string,
  mode: "preview" | "verified" = "verified",
) {
  const { sessionUser } = await options.auth.requireConnectedState();
  const details =
    mode === "preview"
      ? await options.libraryService.getReviewManifest(packId)
      : await options.libraryService.getPack(packId);
  const tg = details.pack.telegram;
  if (!tg || !sessionUser || (tg.accountId && tg.accountId !== sessionUser.id))
    throw Error("Connect the Telegram account that owns this link.");
  const remote = await options.syncService.getRemoteStickerSetOrThrow(
    tg.stickerSetId,
  );
  await recoverUpload(options, details, remote);
  return { details, remote, review: compareProject(details, remote) };
}

// Choices rebase the draft only. Publishing requires a fresh, separate confirmation.
export async function resolveReview(
  options: TelegramPackMutationServiceOptions,
  input: ResolveReviewInput,
) {
  const { details, remote, review } = await loadReview(options, input.packId);
  const { pack } = details;
  const tg = pack.telegram!;
  if (
    input.revision !== review.revision ||
    input.fingerprint !== review.fingerprint
  )
    throw Error("The project or Telegram changed. Review again.");
  const conflicts = review.rows.filter((row) => row.conflict);
  if (!conflicts.length || conflicts.some((row) => !input.choices[row.key]))
    throw Error("Choose a version for each conflict.");
  const accept = (key: string) =>
    conflicts.some((row) => row.key === key) &&
    input.choices[key] === "telegram";
  if (accept("title")) {
    pack.telegramTitle = remote.title === pack.name ? undefined : remote.title;
    tg.title = remote.title;
  }
  tg.baselineTitle = remote.title;
  if (conflicts.some((r) => r.key === "cover")) tg.coverChanged = true;
  if (accept("cover")) {
    const icon = getIconSticker(details);
    if (icon) details.stickers = details.stickers.filter((s) => s !== icon);
    pack.iconStickerId = null;
    tg.thumbnailPath = null;
    tg.coverChanged = false;
  }
  tg.baselineCover = coverIdentity(remote);
  tg.remoteChanged = false;
  const downloads = new Map<string, string>();
  const stage = await fs.mkdtemp(path.join(pack.rootPath, ".review-"));
  try {
    const items = getPackStickers(details);
    const icon = getIconSticker(details);
    const pending = new Map(tg.pendingRemovals?.map((i) => [i.stickerId, i]));
    const live = new Map(remote.stickers.map((i) => [i.stickerId, i]));
    const retained = items.filter((item) => {
      const old = item.telegram;
      if (!old || live.has(old.stickerId)) return true;
      if (accept("item:" + old.stickerId)) return false;
      delete item.telegram;
      return true;
    });
    const removals: TelegramStickerMetadata[] = [];
    for (const current of remote.stickers) {
      const id = current.stickerId;
      const item = retained.find((s) => s.telegram?.stickerId === id);
      const old = item?.telegram;
      const usePhone = accept(
        (item ? "item:" : pending.has(id) ? "remove:" : "new:") + id,
      );
      if (item && old && (sameFile(old, current) || !usePhone)) {
        if (usePhone) item.emojiList = current.emojiList;
        item.telegram = metadata(
          current,
          sameFile(old, current) ? old.baselineStickerHash : null,
        );
        continue;
      }
      if (!usePhone) {
        removals.push(metadata(current, null));
        continue;
      }
      const file = await options.auth.tdlibService.downloadFile(
        current.numericFileId,
      );
      if (
        !file.localPath ||
        (current.fileUniqueId && file.fileUniqueId !== current.fileUniqueId)
      )
        throw Error("Could not verify phone media. Project unchanged.");
      const { sha256, buffer, sizeBytes } = await validateOutputWithHash(
        file.localPath,
        "sticker",
        await resolveBackendCommand(),
      );
      const localId = randomUUID();
      const relativePath = localId + ".webm";
      const staged = path.join(stage, relativePath);
      await fs.writeFile(staged, buffer);
      downloads.set(localId, staged);
      const next = {
        id: localId,
        packId: pack.id,
        relativePath,
        absolutePath: path.join(pack.rootPath, "webm", relativePath),
        originalFileName: `Telegram #${current.position + 1}.webm`,
        emojiList: current.emojiList,
        order: current.position,
        sha256,
        sizeBytes,
        importedAt: nowIso(),
        updatedAt: nowIso(),
        downloadState: "ready" as const,
        telegram: metadata(current, sha256),
      };
      retained.splice(
        item ? retained.indexOf(item) : current.position,
        item ? 1 : 0,
        next,
      );
    }
    if (accept("order")) {
      const sorted = retained
        .filter((s) => s.telegram)
        .sort((a, b) => a.telegram!.position - b.telegram!.position);
      retained.forEach((s, i) => {
        if (s.telegram) retained[i] = sorted.shift()!;
      });
    }
    tg.inFlight = undefined;
    tg.pendingRemovals = removals;
    tg.dirty = true;
    tg.syncState = "stale";
    tg.lastSyncError = null;
    details.stickers = icon ? [...retained, icon] : retained;
    details.stickers.forEach((s, i) => {
      s.order = i;
    });
    return await options.libraryService.saveReviewedProject(details, downloads);
  } finally {
    await fs.rm(stage, { force: true, recursive: true });
  }
}
