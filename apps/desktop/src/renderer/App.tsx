import { useCallback, useState } from "react";
import Box from "@mui/material/Box";
import CssBaseline from "@mui/material/CssBaseline";
import { ThemeProvider } from "@mui/material/styles";
import { ConversionFailureDialog } from "./components/ConversionFailureDialog";
import { ConversionStatus } from "./components/ConversionStatus";
import { SidebarControls } from "./components/packPanel/PackPanelHeader";
import { PackPanel } from "./components/PackPanel";
import { useLibraryModel } from "./components/library/useLibraryModel";
import { ImportedEmojiReview } from "./components/emojiReview/ImportedEmojiReview";
import { EmojiSettingsCommand } from "./components/emojiReview/EmojiSettings";
import { CommandCenter } from "./components/CommandCenter";
import { LibraryView, NewPack } from "./components/ProjectLibrary";
import { SyncWarningDialog } from "./components/SyncWarningDialog";
import { TelegramErrorDialog } from "./components/TelegramErrorDialog";
import { useDesktopAppState } from "./hooks/useDesktopAppState";
import { appTheme } from "./theme";
import { LibraryMenus } from "./components/library/LibraryMenus";
import { LibraryDialogs } from "./components/library/LibraryDialogs";
import "./workspace.css";

type DesktopAppState = ReturnType<typeof useDesktopAppState>;
function useLibrary(
  appState: DesktopAppState,
  onSyncTelegramPacks: () => Promise<unknown>,
) {
  const [reviewId, setReviewId] = useState<string | null>(null);
  const props = {
    onReviewPack: setReviewId,
    refreshDetails: appState.refreshDetails,
    packs: appState.packs,
    telegramState: appState.telegramState,
    telegramSyncInProgress: appState.telegramSyncInProgress,
    telegramSyncRecommended: appState.telegramSyncRecommended,
    selectedPackId: appState.selectedPackId,

    onSubmitTelegramTdlibParameters: appState.submitTelegramTdlibParameters,
    onSubmitTelegramPhoneNumber: appState.submitTelegramPhoneNumber,
    onSubmitTelegramCode: appState.submitTelegramCode,
    onSubmitTelegramPassword: appState.submitTelegramPassword,
    onLogoutTelegram: appState.logoutTelegram,
    onResetTelegram: appState.resetTelegram,
    onSyncTelegramPacks: onSyncTelegramPacks,
    refreshPacks: appState.refreshPacks,
    setSelectedPackId: (id: string | null) => {
      setReviewId(null);
      appState.setSelectedPackId(id);
    },
  };
  return { props, model: useLibraryModel(props), reviewId, setReviewId };
}

function MainPanel({
  appState,
  library,
}: {
  appState: DesktopAppState;
  library: ReturnType<typeof useLibrary>;
}) {
  const { details } = appState;

  return (
    <Box
      sx={{
        flex: 1,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <PackPanel
        key={details?.pack.id ?? "welcome"}
        onImported={library.model.reviewAdded}
        compactInspector={library.model.compactInspector}
        packAlerts={appState.packs
          .filter(
            ({ publication, telegram }) =>
              publication || telegram?.inFlight || telegram?.remoteChanged,
          )
          .map(({ id, name, publication, telegram }) => ({
            id,
            name,
            action:
              publication || telegram?.inFlight
                ? "Resume upload"
                : "Review phone edits",
            disabled: telegram?.syncState === "syncing",
            open: () => {
              library.model.setQuery("");
              library.props.setSelectedPackId(id);
              library.props.onReviewPack(id);
            },
          }))}
        onShowSidebar={
          library.model.sidebarVisible
            ? undefined
            : () => library.model.setSidebarVisible(true)
        }
        reviewRequested={!!details && details.pack.id === library.reviewId}
        onDismissReview={() => library.setReviewId(null)}
        onConnect={() => library.model.setTelegramDialogOpen(true)}
        details={details}
        converting={appState.converting}
        telegramConnected={appState.telegramConnected}
        telegramPublishing={isPackActionInProgress(
          details,
          "local",
          appState.telegramPublishingPackIds,
        )}
        telegramUpdating={isPackActionInProgress(
          details,
          "telegram",
          appState.telegramUpdatingPackIds,
        )}
        setDetails={appState.setDetails}
        refreshDetails={appState.refreshDetails}
        refreshPacks={appState.refreshPacks}
        setSelectedPackId={appState.setSelectedPackId}
        onPublishLocalPack={appState.publishLocalPack}
        onDownloadTelegramPackMedia={appState.downloadTelegramPackMedia}
        onUpdateTelegramPack={appState.updateTelegramPack}
      />
    </Box>
  );
}

function isPackActionInProgress(
  details: DesktopAppState["details"],
  source: "local" | "telegram",
  packIds: readonly string[],
) {
  return details &&
    (source === "local" ? !details.pack.telegram : !!details.pack.telegram)
    ? packIds.includes(details.pack.id)
    : false;
}

function AppDialogs({
  appState,
  syncWarning,
  onConfirmSync,
  onDismissSyncWarning,
}: {
  appState: DesktopAppState;
  syncWarning: { packs: { packId: string; name: string }[] } | null;
  onConfirmSync: () => void;
  onDismissSyncWarning: () => void;
}) {
  return (
    <>
      <AppConversionFailureDialog appState={appState} />
      <AppTelegramErrorDialog appState={appState} />
      <SyncWarningDialog
        open={syncWarning !== null}
        packs={syncWarning?.packs ?? []}
        onConfirm={onConfirmSync}
        onCancel={onDismissSyncWarning}
      />
    </>
  );
}

function AppConversionFailureDialog({
  appState,
}: {
  appState: DesktopAppState;
}) {
  const { failureDialog } = appState;

  return (
    <ConversionFailureDialog
      open={failureDialog !== null}
      packName={failureDialog?.packName ?? null}
      successCount={failureDialog?.successCount ?? 0}
      failureCount={failureDialog?.failureCount ?? 0}
      failures={failureDialog?.failures ?? []}
      onClose={appState.dismissFailureDialog}
    />
  );
}

function AppTelegramErrorDialog({ appState }: { appState: DesktopAppState }) {
  const { telegramErrorDialog } = appState;

  return (
    <TelegramErrorDialog
      open={telegramErrorDialog !== null}
      title={telegramErrorDialog?.title ?? "Telegram request failed"}
      message={telegramErrorDialog?.message ?? "Telegram request failed."}
      onClose={appState.dismissTelegramErrorDialog}
    />
  );
}

export function App() {
  const appState = useDesktopAppState();

  const [syncWarning, setSyncWarning] = useState<{
    packs: { packId: string; name: string }[];
  } | null>(null);

  const handleSyncTelegramPacks = useCallback(async () => {
    const pending =
      await window.stickerSmith.telegram.getPacksWithPendingEdits();
    if (pending.length > 0) {
      setSyncWarning({ packs: pending });
      return;
    }
    await appState.syncTelegramPacks();
  }, [appState.syncTelegramPacks]);

  const handleConfirmSync = useCallback(() => {
    setSyncWarning(null);
    void appState.syncTelegramPacks().catch(() => undefined);
  }, [appState.syncTelegramPacks]);

  const handleDismissSyncWarning = useCallback(() => {
    setSyncWarning(null);
  }, []);

  const library = useLibrary(appState, handleSyncTelegramPacks);
  return (
    <ThemeProvider theme={appTheme}>
      <CssBaseline />
      <Box
        sx={{
          display: "flex",
          height: "100vh",
          flexDirection: "column",
          overflow: "hidden",
          bgcolor: "background.default",
        }}
      >
        <CommandCenter>
          <EmojiSettingsCommand />
          <div className="workspace">
            <LibraryView {...library} />
            <div className="work-area">
              {appState.selectedPackId ? (
                <MainPanel appState={appState} library={library} />
              ) : (
                <>
                  <header className="topbar">
                    {!library.model.sidebarVisible && (
                      <SidebarControls
                        onShow={() => library.model.setSidebarVisible(true)}
                      />
                    )}
                    <strong>Sticker Smith</strong>
                  </header>
                  <NewPack {...library} />
                </>
              )}
            </div>
          </div>
        </CommandCenter>
        <ConversionStatus
          events={appState.conversionEvents}
          converting={appState.converting}
        />
      </Box>
      {library.model.batch &&
        !appState.failureDialog &&
        appState.selectedPackId === library.model.batch.details.pack.id && (
          <ImportedEmojiReview
            key={library.model.batch.details.pack.updatedAt}
            batch={library.model.batch}
            onClose={library.model.closeBatch}
            refreshDetails={async (id) => {
              await Promise.all([
                appState.refreshDetails(id),
                appState.refreshPacks(),
              ]);
            }}
          />
        )}
      <LibraryMenus {...library} />
      <LibraryDialogs {...library} />
      <AppDialogs
        appState={appState}
        syncWarning={syncWarning}
        onConfirmSync={handleConfirmSync}
        onDismissSyncWarning={handleDismissSyncWarning}
      />
    </ThemeProvider>
  );
}
