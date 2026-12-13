import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Box, Button, Dialog, IconButton, Tooltip } from "@mui/material";
import Add from "@mui/icons-material/Add";
import ChevronRight from "@mui/icons-material/ChevronRight";
import FolderOpen from "@mui/icons-material/FolderOpen";
import CollectionsOutlined from "@mui/icons-material/CollectionsOutlined";
import Telegram from "@mui/icons-material/Telegram";
import Refresh from "@mui/icons-material/Refresh";
import Search from "@mui/icons-material/Search";
import Close from "@mui/icons-material/Close";
import Star from "@mui/icons-material/Star";
import StarBorder from "@mui/icons-material/StarBorder";
import ViewSidebarOutlined from "@mui/icons-material/ViewSidebarOutlined";
import VisibilityOutlined from "@mui/icons-material/VisibilityOutlined";
import VisibilityOffOutlined from "@mui/icons-material/VisibilityOffOutlined";
import Smartphone from "@mui/icons-material/Smartphone";
import Replay from "@mui/icons-material/Replay";
import type { StickerPack } from "@sticker-smith/shared";
import { AgentAccess } from "./AgentAccess";
import { useCommands, shortcutLabel } from "./CommandCenter";
import { packThumbnailMediaProps } from "../utils/fileUrl";
import { formatTelegramSyncStateLabel } from "../utils/telegramSyncState";
import type { LibraryProps } from "./library/types";
import type { LibraryModel } from "./library/useLibraryModel";

type Library = { model: LibraryModel; props: LibraryProps };

function TelegramImport({
  model,
  props,
  compact,
}: Library & { compact?: boolean }) {
  const refresh = model.telegramReady && model.telegramPacks.length > 0;
  const label = model.telegramSyncBusy
    ? "Sync in progress"
    : refresh
      ? "Check Telegram for changes"
      : "Import from Telegram";
  const action = () =>
    model.telegramReady
      ? void props.onSyncTelegramPacks().catch(() => undefined)
      : model.setTelegramDialogOpen(true);
  return compact ? (
    <IconButton
      size="small"
      aria-label={label}
      title={label}
      disabled={model.telegramSyncBusy}
      onClick={action}
    >
      <Refresh />
    </IconButton>
  ) : (
    <Button
      color="inherit"
      startIcon={refresh ? <Refresh /> : <Telegram />}
      disabled={model.telegramSyncBusy}
      onClick={action}
    >
      {label}
    </Button>
  );
}

export function AddMedia({
  onFiles,
  onFolder,
}: {
  onFiles: () => void;
  onFolder: () => void;
}) {
  return (
    <div className="media-actions">
      <Button variant="contained" startIcon={<Add />} onClick={onFiles}>
        Choose files
      </Button>
      <Button
        color="inherit"
        variant="outlined"
        startIcon={<FolderOpen />}
        onClick={onFolder}
      >
        Import folder
      </Button>
    </div>
  );
}

export function NewPack({
  model,
  props,
  dialog = false,
}: Library & { dialog?: boolean }) {
  const close = () => model.setCreating(false);
  return (
    <section className="empty-sheet">
      {dialog && (
        <IconButton
          size="small"
          aria-label="Cancel new pack"
          onClick={close}
          sx={{ position: "absolute", top: 10, right: 10 }}
        >
          <Close />
        </IconButton>
      )}
      <CollectionsOutlined className="empty-icon" />
      <h1 id={dialog ? "new-title" : undefined}>
        {dialog
          ? "New pack"
          : props.packs.length
            ? "Open a pack or start a new one"
            : "Make a sticker pack"}
      </h1>
      <p>
        {!dialog && props.packs.length
          ? model.sidebarVisible
            ? "Select a pack in the sidebar to continue editing."
            : "Search commands and packs to continue editing."
          : "Choose images, GIFs or videos to convert to WebM."}
      </p>
      <AddMedia
        onFiles={() => {
          close();
          void model.handleImportFiles();
        }}
        onFolder={() => {
          close();
          void model.handleImportDir();
        }}
      />
      <Button
        onClick={() => {
          close();
          model.setCreateDialogOpen(true);
        }}
      >
        Start with an empty pack
      </Button>
      {!dialog && <TelegramImport model={model} props={props} />}
    </section>
  );
}

function PackRow({ pack, model, props }: Library & { pack: StickerPack }) {
  const tg = pack.telegram;
  const resume = !!(pack.publication || tg?.inFlight);
  const review = resume || tg?.remoteChanged;
  const current = pack.id === props.selectedPackId;
  const starred = model.stars.has(pack.id);
  const starLabel = (starred ? "Unstar " : "Star ") + pack.name;
  const thumbnail = pack.thumbnailPath ?? pack.previews?.[0];
  const slug = tg?.shortName ?? pack.publication?.shortName;
  const link = slug && "t.me/addstickers/" + slug;
  const count = pack.stickerCount ?? 0;
  const status =
    tg?.dirty && tg.syncState !== "syncing" && tg.syncState !== "error"
      ? "Unpublished edits"
      : tg
        ? formatTelegramSyncStateLabel(tg.syncState)
        : "";
  const open = () => {
    model.setQuery("");
    props.setSelectedPackId(pack.id);
  };
  return (
    <li
      className="pack-row"
      data-current={current}
      onContextMenu={(event) => model.handleContextMenu(event, pack)}
    >
      <button
        className="project-link"
        aria-current={current}
        title={link ? pack.name + " · " + link : pack.name}
        onClick={open}
      >
        {thumbnail ? (
          <Box {...packThumbnailMediaProps(pack.name, thumbnail)} alt="" />
        ) : (
          <CollectionsOutlined aria-label={pack.name + " fallback pack icon"} />
        )}
        <span className="pack-label">
          <strong>{pack.name}</strong>
          {!review && (
            <small
              className={
                tg?.dirty
                  ? "edited"
                  : tg?.syncState === "error"
                    ? "attention"
                    : ""
              }
            >
              {model.query && link
                ? link
                : status ||
                  count + " " + (count === 1 ? "sticker" : "stickers")}
              {tg && !model.query && !tg.dirty && " · " + count}
            </small>
          )}
        </span>
      </button>
      {review && (
        <button
          className="pack-alert"
          aria-label={
            (resume ? "Resume upload" : "Review phone edits") +
            " for " +
            pack.name
          }
          disabled={tg?.syncState === "syncing"}
          onClick={() => {
            open();
            props.onReviewPack(pack.id);
          }}
        >
          {resume ? <Replay /> : <Smartphone />}
          <span>{resume ? "Resume upload" : "Review phone edits"}</span>
          <ChevronRight />
        </button>
      )}
      <button
        className="star"
        title={starLabel}
        aria-label={starLabel}
        aria-pressed={starred}
        onClick={() => model.toggleStar(pack.id)}
      >
        {starred ? <Star /> : <StarBorder />}
      </button>
    </li>
  );
}

function PackGroup({
  title,
  packs,
  model,
  props,
}: Library & { title: string; packs: StickerPack[] }) {
  const [collapsed, setCollapsed] = useState(false);
  const active = packs.some((p) => p.id === props.selectedPackId);
  useEffect(() => {
    if (active) setCollapsed(false);
  }, [active, props.selectedPackId]);
  const open = !!model.query || !collapsed;
  if (model.query && !packs.length) return null;
  return (
    <section aria-label={title}>
      <button
        className="disclosure"
        aria-expanded={open}
        disabled={!!model.query}
        onClick={() => setCollapsed(!collapsed)}
      >
        <ChevronRight />
        {title}
        <span>{packs.length}</span>
      </button>
      {open && (
        <ul>
          {packs.map((pack) => (
            <PackRow key={pack.id} pack={pack} props={props} model={model} />
          ))}
          {!packs.length && (
            <li className="group-hint">
              {title !== "Telegram" ? (
                "No drafts yet"
              ) : props.selectedPackId ? (
                <TelegramImport model={model} props={props} />
              ) : (
                "No linked packs yet"
              )}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

export function LibraryView({ model, props }: Library) {
  const list = useRef<HTMLDivElement>(null);
  const account = props.telegramState?.sessionUser;
  const active = props.packs.find((p) => p.id === props.selectedPackId);
  useCommands("Workspace", [
    { label: "New pack", shortcut: "n", run: () => model.setCreating(true) },
    {
      label: model.sidebarVisible ? "Hide sidebar" : "Show sidebar",
      shortcut: "b",
      run: () => model.setSidebarVisible(!model.sidebarVisible),
    },
    {
      label: "Find pack in sidebar",
      shortcut: "shift+f",
      run: () => {
        model.setSidebarVisible(true);
        requestAnimationFrame(() => {
          model.search.current?.focus();
          model.search.current?.select();
        });
      },
    },
    {
      label: active && model.stars.has(active.id) ? "Unstar pack" : "Star pack",
      run: active ? () => model.toggleStar(active.id) : undefined,
    },
    ...props.packs
      .filter((pack) => pack.telegram?.syncState !== "unsupported")
      .map((pack) => ({
        label: pack.name,
        pack,
        run: () => {
          model.setQuery("");
          props.setSelectedPackId(pack.id);
        },
      })),
  ]);
  useEffect(() => {
    if (model.query || !model.sidebarVisible) return;
    const frame = requestAnimationFrame(() =>
      list.current
        ?.querySelector('[aria-current="true"]')
        ?.scrollIntoView?.({ block: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [
    props.selectedPackId,
    !!active?.telegram,
    model.query,
    model.sidebarVisible,
    model.stars.has(props.selectedPackId ?? ""),
  ]);
  function navigate(e: KeyboardEvent<HTMLElement>) {
    if (e.nativeEvent.isComposing) return;
    const rows = Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>(".project-link") ?? [],
    );
    if (e.key === "Escape") {
      e.preventDefault();
      if (model.query) {
        model.setQuery("");
        model.search.current?.focus();
      } else
        list.current
          ?.querySelector<HTMLButtonElement>('[aria-current="true"]')
          ?.focus();
      return;
    }
    if (e.target === model.search.current && e.key === "Enter" && rows.length) {
      e.preventDefault();
      rows[0].click();
      rows[0].focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const index =
      rows.findIndex(
        (row) =>
          e.target instanceof Element &&
          row.closest(".pack-row") === e.target.closest(".pack-row"),
      ) + (e.key === "ArrowDown" ? 1 : -1);
    if (index < 0) model.search.current?.focus();
    else rows[Math.min(index, rows.length - 1)]?.focus();
  }
  return (
    <>
      <aside
        className="library"
        aria-label="Pack library"
        hidden={!model.sidebarVisible}
        onKeyDown={navigate}
      >
        <div className="side-title">
          <div className="app-mark">
            <span className="app-monogram" aria-hidden="true">
              St
            </span>
            Sticker Smith
          </div>
          {model.sidebarVisible && (
            <Tooltip
              classes={{ popper: "workspace-hint" }}
              describeChild
              title={"Hide sidebar  " + shortcutLabel("b")}
            >
              <IconButton
                size="small"
                aria-label="Hide sidebar"
                onClick={() => model.setSidebarVisible(false)}
              >
                <ViewSidebarOutlined />
              </IconButton>
            </Tooltip>
          )}
        </div>
        <div className="library-title">
          <strong>Packs</strong>
          <Button
            title={"New pack  " + shortcutLabel("n")}
            startIcon={<Add />}
            onClick={() => model.setCreating(true)}
          >
            New pack
          </Button>
        </div>
        <div className="search">
          <label htmlFor="pack-search">
            <Search />
          </label>
          <input
            title={"Find pack in sidebar  " + shortcutLabel("shift+f")}
            id="pack-search"
            ref={model.search}
            type="search"
            placeholder="Find pack or link"
            aria-label="Find pack or link"
            value={model.query}
            onChange={(e) => model.setQuery(e.target.value)}
          />
        </div>
        <div className="pack-list" ref={list}>
          <PackGroup
            title="Telegram"
            packs={model.linked}
            model={model}
            props={props}
          />
          <PackGroup
            title="Local drafts"
            packs={model.local}
            model={model}
            props={props}
          />
          {model.query && !model.linked.length && !model.local.length && (
            <p role="status">No matching packs. Try a name or Telegram link.</p>
          )}
        </div>
        {props.telegramSyncRecommended &&
          model.telegramReady &&
          !model.telegramSyncBusy && (
            <button
              className="sync-note"
              onClick={() =>
                void props.onSyncTelegramPacks().catch(() => undefined)
              }
            >
              Check for existing packs
            </button>
          )}
        {window.stickerSmith?.review && (
          <AgentAccess api={window.stickerSmith.review} packs={props.packs} />
        )}
        {!!model.unsupportedTelegramPacks.length && (
          <button
            className="unsupported-toggle"
            onClick={() => model.setShowUnsupportedTelegram((show) => !show)}
          >
            {model.showUnsupportedTelegram ? (
              <VisibilityOffOutlined />
            ) : (
              <VisibilityOutlined />
            )}
            {model.showUnsupportedTelegram ? "Hide" : "Show"} unsupported
            stickers
          </button>
        )}
        <footer className="account">
          <button
            aria-label="Telegram account"
            onClick={(e) => model.setTelegramMenuAnchor(e.currentTarget)}
          >
            <Telegram />
            <span>
              {model.telegramSyncBusy
                ? "Sync in progress"
                : account?.displayName || "Telegram"}
            </span>
            <ChevronRight />
          </button>
          {model.telegramReady && model.telegramPacks.length > 0 && (
            <TelegramImport compact model={model} props={props} />
          )}
        </footer>
      </aside>
      <Dialog
        maxWidth="xs"
        fullWidth
        open={model.creating}
        onClose={() => model.setCreating(false)}
        aria-labelledby="new-title"
      >
        <NewPack dialog model={model} props={props} />
      </Dialog>
    </>
  );
}
