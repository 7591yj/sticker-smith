import { lazy, Suspense, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  LinearProgress,
  TextField,
} from "@mui/material";
import {
  telegramShortNameSchema,
  telegramRequiredEmojiListSchema,
  type ResolveReviewInput,
  type StickerPackDetails,
  type TelegramReview,
} from "@sticker-smith/shared";
import type { PackPanelProps } from "./packPanel/types";
import { QRCodeSVG } from "qrcode.react";
import LockOutlined from "@mui/icons-material/LockOutlined";
import ArrowBack from "@mui/icons-material/ArrowBack";
import CheckCircle from "@mui/icons-material/CheckCircle";
import { ReviewChoices } from "./ReviewChoices";
import { ReviewValue } from "./ReviewValue";
import { DeleteStickersDialog } from "./stickerList/DeleteStickersDialog";
import { isOversized } from "./stickerList/stickerStatus";
import { toFileUrl } from "../utils/fileUrl";
import { formatBytes } from "./fileBrowser/utils";
const EmojiPickerDialog = lazy(() =>
  import("./EmojiPickerDialog").then(({ EmojiPickerDialog }) => ({
    default: EmojiPickerDialog,
  })),
);
const timestamp = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

type Props = Pick<
  PackPanelProps,
  | "onPublishLocalPack"
  | "onUpdateTelegramPack"
  | "refreshDetails"
  | "telegramConnected"
  | "onConnect"
> & {
  details: StickerPackDetails;
  refresh: () => Promise<unknown>;
  onClose: () => void;
  onRevealSticker?: (id: string) => void;
};

function initialLink({ pack }: StickerPackDetails) {
  const slug = pack.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return (
    pack.publication?.shortName ??
    pack.telegram?.shortName ??
    pack.telegramShortName ??
    (telegramShortNameSchema.safeParse(slug).success
      ? slug
      : `stickers_${slug || pack.id.replace(/-/g, "").slice(0, 6)}`)
  );
}

export function TelegramPublishDialog({
  details,
  refresh,
  refreshDetails,
  onClose,
  onRevealSticker,
  telegramConnected,
  onConnect,
  onPublishLocalPack,
  onUpdateTelegramPack,
}: Props) {
  const { pack, stickers } = details;
  const tg = pack.telegram;
  const pending = pack.publication;
  const projectTitle = pending?.title ?? pack.telegramTitle ?? pack.name;
  const [title, setTitle] = useState(projectTitle);
  const [shortName, setShortName] = useState(() => initialLink(details));
  const [review, setReview] = useState<TelegramReview>();
  const [choices, setChoices] = useState<ResolveReviewInput["choices"]>({});
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [copyId, setCopyId] = useState<string>();
  const [emojiId, setEmojiId] = useState<string>();
  const emojiSticker = stickers.find((item) => item.id === emojiId);
  const [editTitle, setEditTitle] = useState(false);
  const members = stickers.filter(
    (i) => i.id !== pack.iconStickerId || i.telegram,
  );
  const firstByHash = new Map<string, number>();
  const duplicates = new Map<string, number>();
  if (!tg) {
    members.forEach((item, index) => {
      if (
        !item.sha256 ||
        (item.downloadState && item.downloadState !== "ready")
      )
        return;
      const first = firstByHash.get(item.sha256);
      if (first === undefined) firstByHash.set(item.sha256, index + 1);
      else duplicates.set(item.id, first);
    });
  }
  const originals = new Set(duplicates.values());
  const invalid = members.filter(
    (i) => !telegramRequiredEmojiListSchema.safeParse(i.emojiList).success,
  );
  const media = stickers.filter(
    (i) => i.pendingIcon || (i.downloadState && i.downloadState !== "ready"),
  );
  const oversized = stickers.filter((item) =>
    isOversized(item, pack.iconStickerId),
  );
  const firstProblem = invalid[0] ?? media[0] ?? oversized[0];
  const validLink = telegramShortNameSchema.safeParse(shortName).success;
  const validTitle = !!title.trim() && [...title.trim()].length <= 64;
  const titleEdited = !!tg && title.trim() !== projectTitle;
  const link = "https://t.me/addstickers/" + shortName.trim();
  const rows = review?.rows ?? [];
  const conflicts = rows.filter((r) => r.conflict);
  const unresolved = conflicts.filter((r) => !choices[r.key]).length;
  const changed = rows.filter((r) => r.changed || r.conflict);
  const resolving = conflicts.length > 0;
  const [applied, setApplied] = useState(false);
  const problems = new Set(
    [...invalid, ...media, ...oversized].map((item) => item.id),
  );
  const waiting = !!tg && !review;
  const blocked =
    !!firstProblem ||
    !members.length ||
    members.length > 120 ||
    !validTitle ||
    !validLink;
  useEffect(() => {
    if (!tg || !telegramConnected || receipt) return;
    let active = true;
    setChoices({});
    setReview(undefined);
    setError("");
    void window.stickerSmith.telegram
      .review({ packId: pack.id })
      .then((next) => {
        if (active) setReview(next);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [pack.id, pack.updatedAt, !!tg, telegramConnected, reload, receipt]);
  useEffect(() => {
    setTitle(projectTitle);
    setEditTitle(false);
  }, [projectTitle]);

  async function unlockDraft() {
    setBusy(true);
    setError("");
    try {
      await window.stickerSmith.telegram.unlockUnsentDraft({
        packId: pack.id,
        revision: pack.updatedAt,
      });
      await refresh();
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const packId = pack.id;
      if (tg && review) {
        const reference = {
          revision: review.revision,
          fingerprint: review.fingerprint,
        };
        if (titleEdited) {
          await window.stickerSmith.packs.setTelegramTitle({
            packId,
            revision: pack.updatedAt,
            title: title.trim() === pack.name ? null : title.trim(),
          });
          await refresh();
          return;
        }
        if (conflicts.length) {
          await window.stickerSmith.telegram.resolveReview({
            packId,
            ...reference,
            choices,
          });
          setApplied(true);
          await refresh();
          return;
        }
        await onUpdateTelegramPack({ packId, review: reference });
      } else if (!tg) {
        await onPublishLocalPack({
          packId,
          title: title.trim(),
          shortName: shortName.trim(),
          revision: pack.updatedAt,
        });
      } else return;
      setReceipt(true);
      if (!tg) await refreshDetails(packId);
    } catch (e) {
      setError(String(e));
      setReview(undefined);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  const label = titleEdited
    ? "Save title & review"
    : conflicts.length
      ? "Apply choices to draft"
      : tg?.inFlight
        ? "Resume upload"
        : tg
          ? changed.length
            ? "Update this link"
            : "Verify link"
          : pending
            ? "Resume upload"
            : "Publish to Telegram";
  const disabled =
    busy ||
    waiting ||
    (titleEdited ? !validTitle : conflicts.length ? !!unresolved : blocked);
  const heading = receipt
    ? "Published link verified"
    : tg?.inFlight || pending
      ? "Resume interrupted upload"
      : tg
        ? "Review Telegram update"
        : "Review before publishing";
  const visible = showAll || !changed.length ? rows : changed;
  const showBaseline = visible.some((row) => row.verified !== row.live);
  return (
    <Dialog
      open
      fullScreen
      aria-labelledby="review-title"
      onClose={busy ? undefined : onClose}
    >
      <header className="topbar">
        <Button
          color="inherit"
          startIcon={<ArrowBack />}
          onClick={onClose}
          disabled={busy}
        >
          {receipt ? "Done" : "Back to pack"}
        </Button>
        <strong className="review-name">{pack.name}</strong>
      </header>
      {busy && <LinearProgress />}
      {receipt ? (
        <main className="receipt">
          <CheckCircle color="success" sx={{ fontSize: 46 }} />
          <h1 id="review-title">{heading}</h1>
          <p>
            {members.length} stickers verified. Future updates use this same
            link.
          </p>
          <QRCodeSVG
            value={link}
            size={194}
            marginSize={2}
            title="Published Telegram link"
          />
          <strong>{link}</strong>
          <p>
            Scan to open on your phone.
            {tg?.lastPublishedAt &&
              " Published " + timestamp.format(new Date(tg.lastPublishedAt))}
          </p>
          <div className="actions">
            <Button color="inherit" onClick={onClose}>
              Back to pack
            </Button>
            <Button
              variant="contained"
              onClick={() =>
                void navigator.clipboard.writeText(link).then(
                  () => setCopyStatus("Copied"),
                  () => setCopyStatus("Select and copy the link above."),
                )
              }
            >
              Copy link
            </Button>
          </div>
          <span role="status">{copyStatus}</span>
        </main>
      ) : (
        <main className="review">
          <section className="changes">
            <h1 id="review-title">{heading}</h1>
            {pending && (
              <Alert severity="info">
                This upload stopped before confirmation. Resume to check the
                original link and finish publishing.
              </Alert>
            )}
            {tg?.inFlight && (
              <Alert severity="info">
                The previous upload stopped before confirmation. We’ll compare
                the last file with Telegram before sending anything else.
              </Alert>
            )}
            {waiting && telegramConnected && !error && (
              <LinearProgress aria-label="Checking Telegram" />
            )}
            {error && (
              <Alert
                severity="error"
                action={
                  tg ? (
                    <Button onClick={() => setReload((n) => n + 1)}>
                      Check again
                    </Button>
                  ) : undefined
                }
              >
                {error}
              </Alert>
            )}
            {resolving && (
              <ReviewChoices
                conflicts={conflicts}
                choices={choices}
                onChange={setChoices}
                busy={busy}
              />
            )}
            {applied && !waiting && !resolving && (
              <Alert severity="success" role="status">
                Draft saved against the latest Telegram version. Nothing has
                been sent yet.
              </Alert>
            )}
            {tg && !waiting && !changed.length && (
              <Alert severity="success">
                The pack matches Telegram. No changes to send.
              </Alert>
            )}
            {!resolving && (tg ? rows.length > 0 : members.length > 0) && (
              <>
                <div className="heading-row">
                  <h2>
                    {tg
                      ? `${changed.length} ${changed.length === 1 ? "difference" : "differences"}`
                      : `${members.length} stickers to publish`}
                  </h2>
                  {tg &&
                    changed.length > 0 &&
                    changed.length !== rows.length && (
                      <Button size="small" onClick={() => setShowAll(!showAll)}>
                        {showAll ? "Changes only" : "Show all"}
                      </Button>
                    )}
                  {!tg && pack.iconStickerId && <p>Includes a custom cover</p>}
                </div>
                {tg && !!changed.length && (
                  <p className="review-summary">
                    Only the listed changes will be sent to this link.
                  </p>
                )}
                {!tg && (
                  <p className="review-summary">
                    {formatBytes(
                      members.reduce((sum, item) => sum + item.sizeBytes, 0),
                    )}{" "}
                    total ·{" "}
                    {members.filter((item) => !problems.has(item.id)).length} of{" "}
                    {members.length} have emoji and media within the size limit.
                  </p>
                )}
                {!!duplicates.size && (
                  <Alert severity="warning">
                    {duplicates.size}{" "}
                    {duplicates.size === 1 ? "extra copy" : "extra copies"} of{" "}
                    {originals.size === 1
                      ? "sticker #" + [...originals][0]
                      : originals.size + " stickers"}
                    .
                    {pending
                      ? " This upload keeps every copy."
                      : " Keep them or remove individual copies below."}
                  </Alert>
                )}
                {tg ? (
                  <table
                    className="diff"
                    aria-label="Proposed Telegram changes"
                  >
                    <thead>
                      <tr>
                        <th>Source</th>
                        {showBaseline && <th>Last verified</th>}
                        <th>Telegram now</th>
                        <th>Proposed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((row) => (
                        <tr key={row.key}>
                          <th scope="row">
                            {row.preview && (
                              <img
                                width="48"
                                height="48"
                                loading="lazy"
                                alt=""
                                src={toFileUrl(row.preview) + "&poster"}
                              />
                            )}
                            {row.label}
                          </th>
                          {showBaseline && (
                            <td>
                              <ReviewValue value={row.verified} />
                            </td>
                          )}
                          <td>
                            <ReviewValue value={row.live} />
                          </td>
                          <td>
                            <span className="change-kind">
                              {!row.changed
                                ? "Unchanged"
                                : row.key === "cover" &&
                                    row.source === "Keep Telegram cover"
                                  ? "Keep current cover"
                                  : "Will be sent"}
                            </span>
                            <ReviewValue value={row.source} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <ol className="publish-list" data-small={members.length <= 4}>
                    {members.map((item, index) => {
                      const label = `#${index + 1} ${item.originalFileName ?? item.relativePath}`;
                      const emoji = item.emojiList.join(" ");
                      return (
                        <li key={item.id}>
                          {item.absolutePath && (
                            <img
                              width="62"
                              height="62"
                              loading="lazy"
                              alt=""
                              src={toFileUrl(item.absolutePath) + "&poster"}
                            />
                          )}
                          <span>
                            {label}
                            <small
                              className={
                                problems.has(item.id) ? "attention" : ""
                              }
                            >
                              {formatBytes(item.sizeBytes)}
                              {duplicates.has(item.id) && (
                                <span className="attention">
                                  {" "}
                                  · Same video as #{duplicates.get(item.id)}
                                </span>
                              )}
                              {oversized.includes(item)
                                ? " · Too large"
                                : media.includes(item)
                                  ? " · Media unavailable"
                                  : ""}
                            </small>
                            {!pending && duplicates.has(item.id) && (
                              <button
                                className="remove-copy"
                                disabled={busy}
                                aria-label={"Remove copy " + label}
                                onClick={() => setCopyId(item.id)}
                              >
                                Remove copy…
                              </button>
                            )}
                          </span>
                          {pending ? (
                            <div className="locked-emoji">
                              {item.emojiList.length
                                ? item.emojiList.map((glyph, i) => (
                                    <ReviewValue key={i} value={glyph} />
                                  ))
                                : "Needs emoji"}
                            </div>
                          ) : (
                            <button
                              className="review-emoji"
                              aria-label={"Edit emoji for " + label}
                              aria-describedby={"emoji-value-" + item.id}
                              disabled={busy}
                              onClick={() => setEmojiId(item.id)}
                            >
                              <span id={"emoji-value-" + item.id}>
                                {emoji && <ReviewValue value={emoji} />}
                              </span>
                              <strong>{emoji ? "Edit" : "+ Emoji"}</strong>
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </>
            )}
          </section>
          <aside className="destination">
            <h2>Telegram</h2>
            {tg && !editTitle && (
              <div>
                <strong>{projectTitle}</strong>{" "}
                {!waiting && !resolving && (
                  <Button
                    size="small"
                    disabled={busy}
                    onClick={() => setEditTitle(true)}
                  >
                    Edit title
                  </Button>
                )}
              </div>
            )}
            {pending && (
              <div className="locked-destination">
                <span>
                  <LockOutlined /> Locked for this upload
                </span>
                <strong>{title}</strong>
              </div>
            )}
            {!pending && (!tg || editTitle) && (
              <>
                <TextField
                  size="small"
                  fullWidth
                  label="Telegram title"
                  value={title}
                  disabled={busy}
                  onChange={(e) => setTitle(e.target.value)}
                  error={!validTitle}
                  helperText={
                    validTitle
                      ? "Only changes the Telegram title."
                      : "Use 1 to 64 characters."
                  }
                />
                {title !== pack.name && (
                  <Button disabled={busy} onClick={() => setTitle(pack.name)}>
                    Use pack name
                  </Button>
                )}
                {editTitle && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setTitle(projectTitle);
                      setEditTitle(false);
                    }}
                  >
                    Cancel title edit
                  </Button>
                )}
              </>
            )}
            {!tg && !pending && (
              <TextField
                size="small"
                label="Link name"
                value={shortName}
                disabled={busy}
                onChange={(e) => setShortName(e.target.value)}
                error={!validLink}
                helperText="5–64 letters, digits or underscores. Start with a letter."
              />
            )}
            <div className="link-address" title={link}>
              t.me/addstickers/
              <wbr />
              {shortName.trim()}
            </div>
            <p>
              {tg
                ? "Updates keep this link. Anyone who has it will see the changes."
                : pending
                  ? "We’ll check this link before resuming the upload."
                  : "Publishing creates one video pack. Future edits use this same link."}
            </p>
            {tg?.lastSyncedAt && (
              <p>Last verified {timestamp.format(new Date(tg.lastSyncedAt))}</p>
            )}
            {!telegramConnected && (
              <Alert severity="info">
                Connect Telegram to check the link. You can still export WebM
                offline.
              </Alert>
            )}
            {resolving && (
              <ol className="review-steps">
                <li aria-current="step">Choose versions for the draft</li>
                <li>Check stickers and review changes</li>
                <li>{tg?.inFlight ? "Resume upload" : "Update this link"}</li>
              </ol>
            )}
            {!resolving && !waiting && (
              <>
                {firstProblem && (
                  <h3 className="blocker-title">Before sending · Whole pack</h3>
                )}
                {!!invalid.length && (
                  <Alert severity="warning">
                    Choose emoji for {invalid.length}{" "}
                    {invalid.length === 1 ? "sticker" : "stickers"}. Start with{" "}
                    {invalid[0]?.originalFileName ?? invalid[0]?.relativePath}.
                  </Alert>
                )}
                {!!media.length && (
                  <Alert severity="warning">
                    Repair or download {media.length}{" "}
                    {media.length === 1 ? "file" : "files"} first.
                  </Alert>
                )}
                {!!oversized.length && (
                  <Alert severity="warning">
                    {oversized.length === 1
                      ? "One file exceeds"
                      : oversized.length + " files exceed"}{" "}
                    the Telegram size limit. Trim or replace affected media
                    before sending.
                  </Alert>
                )}
                {firstProblem && onRevealSticker && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      onClose();
                      onRevealSticker(firstProblem.id);
                    }}
                  >
                    Show first affected sticker
                  </Button>
                )}
                {(!members.length || members.length > 120) && (
                  <Alert severity="warning">
                    Telegram needs 1 to 120 stickers.
                  </Alert>
                )}
              </>
            )}
            {pending && telegramConnected && (
              <div>
                <p>
                  Want to edit first? We can unlock the draft if Telegram
                  confirms the link is unused.
                </p>
                <Button
                  variant="outlined"
                  fullWidth
                  sx={{ mt: 1 }}
                  disabled={busy}
                  onClick={unlockDraft}
                >
                  Check and unlock draft
                </Button>
              </div>
            )}
            <div className="confirmation">
              {!!conflicts.length && (
                <p role="status">
                  {unresolved
                    ? unresolved +
                      (unresolved === 1 ? " choice left" : " choices left")
                    : "All choices made"}
                </p>
              )}
              {!telegramConnected ? (
                <Button fullWidth variant="contained" onClick={onConnect}>
                  Connect Telegram
                </Button>
              ) : (
                <Button
                  fullWidth
                  size="large"
                  variant="contained"
                  disabled={disabled || !!(tg && editTitle && !titleEdited)}
                  onClick={confirm}
                >
                  {busy ? "Checking…" : label}
                </Button>
              )}
            </div>
          </aside>
        </main>
      )}
      {copyId && !pending && !tg && duplicates.has(copyId) && (
        <DeleteStickersDialog
          stickerIds={[copyId]}
          remoteCount={0}
          onClose={() => setCopyId(undefined)}
          onConfirm={async (stickerIds) => {
            setError("");
            setBusy(true);
            try {
              await window.stickerSmith.stickers.deleteMany({
                packId: pack.id,
                stickerIds,
              });
              await refresh();
            } catch (e) {
              setError(String(e));
            } finally {
              setCopyId(undefined);
              setBusy(false);
            }
          }}
        />
      )}
      {emojiSticker && !tg && !pending && (
        <Suspense fallback={null}>
          <EmojiPickerDialog
            open
            title={
              "Emoji for " +
              (emojiSticker.originalFileName ?? emojiSticker.relativePath)
            }
            initialEmojis={emojiSticker.emojiList}
            onClose={() => setEmojiId(undefined)}
            onConfirm={async (emojis) => {
              try {
                setError("");
                await window.stickerSmith.stickers.setEmojis({
                  packId: pack.id,
                  stickerId: emojiSticker.id,
                  emojis,
                });
                await refresh();
              } catch (e) {
                setError(String(e));
              } finally {
                setEmojiId(undefined);
              }
            }}
          />
        </Suspense>
      )}
    </Dialog>
  );
}
