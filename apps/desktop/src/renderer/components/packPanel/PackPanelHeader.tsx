import { useState } from "react";
import { Button, Menu, MenuItem, Tooltip } from "@mui/material";
import Telegram from "@mui/icons-material/Telegram";
import QrCode from "@mui/icons-material/QrCode";
import type { StickerPackDetails } from "@sticker-smith/shared";
import ViewSidebarOutlined from "@mui/icons-material/ViewSidebarOutlined";
import { useCommands, shortcutLabel } from "../CommandCenter";
import { formatTelegramSyncStateLabel } from "../../utils/telegramSyncState";
import { PackHeaderOverflowMenu } from "./PackHeaderOverflowMenu";
import { PackHeaderImportMenu } from "./PackHeaderImportMenu";
import { ExportDialog, PhoneDialog } from "./DestinationDialogs";
import type { PackPanelActions } from "./usePackPanelActions";
import type { PackPanelProps } from "./types";

export function SidebarControls({
  onShow,
  alerts = [],
}: {
  onShow: () => void;
  alerts?: PackPanelProps["packAlerts"];
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <Tooltip
        classes={{ popper: "workspace-hint" }}
        describeChild
        title={"Show sidebar  " + shortcutLabel("b")}
      >
        <button
          className="icon-tool restore-side"
          aria-label="Show sidebar"
          onClick={onShow}
        >
          <ViewSidebarOutlined />
        </button>
      </Tooltip>
      {!!alerts.length && (
        <>
          <button
            className="alert-count"
            aria-haspopup="menu"
            aria-expanded={!!anchor}
            onClick={(event) => setAnchor(event.currentTarget)}
          >
            {alerts.length} {alerts.length === 1 ? "pack alert" : "pack alerts"}
          </button>
          <Menu
            anchorEl={anchor}
            open={!!anchor}
            onClose={() => setAnchor(null)}
            slotProps={{ list: { "aria-label": "Packs needing attention" } }}
          >
            {alerts.map((alert) => (
              <MenuItem
                key={alert.id}
                disabled={alert.disabled}
                onClick={() => {
                  setAnchor(null);
                  alert.open();
                }}
              >
                <span className="alert-item">
                  {alert.name}
                  <small>{alert.action}</small>
                </span>
              </MenuItem>
            ))}
          </Menu>
        </>
      )}
    </>
  );
}

export function PackPanelHeader({
  details,
  inspector,
  onToggleInspector,
  onShowSidebar,
  packAlerts,
  actions,
  onRename,
  onReview,
  onRefresh,
  onDownloadTelegramPackMedia,
  converting,
  telegramUpdating,
  telegramPublishing,
}: Pick<
  PackPanelProps,
  | "onShowSidebar"
  | "packAlerts"
  | "onDownloadTelegramPackMedia"
  | "converting"
  | "telegramUpdating"
  | "telegramPublishing"
> & {
  inspector: boolean;
  onToggleInspector: () => void;
  actions: PackPanelActions;
  details: StickerPackDetails;
  onRename: () => void;
  onReview: () => void;
  onRefresh: () => Promise<unknown>;
}) {
  const [dialog, setDialog] = useState<"export" | "phone" | null>(null);
  const { pack, stickers } = details;
  const tg = pack.telegram;
  const unsupported = tg?.syncState === "unsupported";
  const busy =
    converting ||
    telegramUpdating ||
    telegramPublishing ||
    tg?.syncState === "syncing";
  const missing = stickers.filter(
    (i) => i.telegram && i.downloadState && i.downloadState !== "ready",
  );
  const members = stickers.filter(
    (s) => s.telegram || s.id !== pack.iconStickerId,
  );
  const resume = pack.publication || tg?.inFlight;
  const link = tg && "t.me/addstickers/" + tg.shortName;
  const syncState = tg && formatTelegramSyncStateLabel(tg.syncState);
  function reviewLabel() {
    if (telegramPublishing) return "Uploading…";
    if (telegramUpdating) return "Updating…";
    if (resume) return "Resume upload";
    return tg ? "Review update" : "Review for Telegram";
  }
  function noticeText() {
    if (tg?.syncState === "syncing") return "Syncing…";
    if (resume)
      return "Upload interrupted. Resume to check what reached Telegram.";
    if (tg?.remoteChanged)
      return "Telegram changed. Compare edits before updating this link.";
    if (missing.length) return "Download missing media to work offline.";
    if (tg && tg.syncState !== "idle" && !tg.dirty) return syncState;
  }
  const notice = noticeText();
  const canImport = !unsupported && !busy && !pack.publication;
  const canReview = !unsupported && !busy && !!(tg || members.length || resume);
  const canExport = !unsupported && !busy && !!stickers.length;
  const [hintDismissed, setHintDismissed] = useState(false);
  function toggleInspector() {
    setHintDismissed(true);
    onToggleInspector();
  }
  const toggleLabel = inspector ? "Hide inspector" : "Show inspector";
  useCommands("Active pack", [
    {
      label: toggleLabel,
      shortcut: "i",
      run: !unsupported && stickers.length ? toggleInspector : undefined,
    },
    {
      label: "Add stickers",
      shortcut: "o",
      run: canImport ? actions.handleImportFiles : undefined,
    },
    {
      label: "Import folder into pack",
      run: canImport ? actions.handleImportDir : undefined,
    },
    {
      label: "Export WebM",
      shortcut: "shift+e",
      run: canExport ? () => setDialog("export") : undefined,
    },
    { label: reviewLabel(), run: canReview ? onReview : undefined },
    {
      label: "Open on phone",
      run: tg && !unsupported ? () => setDialog("phone") : undefined,
    },
  ]);
  return (
    <>
      <header className="topbar">
        {onShowSidebar && (
          <SidebarControls onShow={onShowSidebar} alerts={packAlerts} />
        )}
        <div className="pack-title">
          <h1 title={pack.name}>{pack.name}</h1>
          {link && !unsupported ? (
            <button
              className="link-name"
              aria-label={"Open on phone · " + link}
              onClick={() => setDialog("phone")}
              title={link + " · Open on phone"}
            >
              <span>{link}</span>
              <QrCode aria-hidden="true" />
            </button>
          ) : (
            <small>{syncState ?? "Local draft"}</small>
          )}
        </div>
        {!unsupported && (
          <div className="actions">
            <PackHeaderOverflowMenu
              pack={pack}
              canExport={canExport}
              onRename={onRename}
              onDelete={actions.handleDelete}
              onOpenStickers={actions.handleOpenStickers}
              onChooseIcon={actions.handleChooseIcon}
              onExportStickers={() => setDialog("export")}
            />
            {(!!stickers.length ||
              tg ||
              details.canUndo ||
              details.canRedo) && (
              <PackHeaderImportMenu
                disabled={!canImport}
                onImportFiles={actions.handleImportFiles}
                onImportDir={actions.handleImportDir}
              />
            )}
            <Tooltip
              classes={{ popper: "workspace-hint" }}
              title={busy ? "Telegram is already updating this pack" : ""}
            >
              <span>
                <Button
                  variant="contained"
                  startIcon={<Telegram />}
                  onClick={onReview}
                  disabled={!canReview}
                >
                  {reviewLabel()}
                </Button>
              </span>
            </Tooltip>
            {!!stickers.length && (
              <Tooltip
                classes={{ popper: "workspace-hint" }}
                title={
                  hintDismissed ? "" : toggleLabel + "  " + shortcutLabel("i")
                }
                placement="bottom-end"
                slotProps={{
                  popper: {
                    modifiers: [
                      { name: "offset", options: { offset: [0, 40] } },
                    ],
                  },
                }}
                disableInteractive
                enterDelay={450}
                describeChild
              >
                <button
                  className="icon-tool inspector-toggle"
                  aria-label="Inspector"
                  aria-pressed={inspector}
                  onMouseEnter={() => setHintDismissed(false)}
                  onFocus={() => setHintDismissed(false)}
                  onClick={toggleInspector}
                >
                  <ViewSidebarOutlined />
                </button>
              </Tooltip>
            )}
          </div>
        )}
      </header>
      {!unsupported && notice && (
        <div className="pack-notice" role="status">
          <span>{notice}</span>
          {!!missing.length && (
            <Button
              size="small"
              disabled={busy}
              onClick={() =>
                void onDownloadTelegramPackMedia({ packId: pack.id }).catch(
                  () => undefined,
                )
              }
            >
              Download files ({missing.length})
            </Button>
          )}
        </div>
      )}
      {dialog === "phone" && (
        <PhoneDialog pack={pack} onClose={() => setDialog(null)} />
      )}
      {dialog === "export" && (
        <ExportDialog
          pack={pack}
          onClose={() => setDialog(null)}
          onRefresh={onRefresh}
        />
      )}
    </>
  );
}
