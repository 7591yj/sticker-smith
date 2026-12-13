import { useMediaQuery } from "@mui/material";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import {
  importBatch,
  type ImportBatch,
} from "../emojiReview/importSuggestions";
import type { StickerPack } from "@sticker-smith/shared";
import { appTokens } from "../../../theme/appTokens";

import { getLibraryPackGroups, filterPacks } from "./libraryPackGroups";
import type { PackContextMenuState, LibraryProps } from "./types";

function usePackContextHandlers({
  contextMenu,
  refreshPacks,
  setContextMenu,
  setRenamePack,
}: {
  contextMenu: PackContextMenuState;
  refreshPacks: () => Promise<StickerPack[]>;

  setContextMenu: (menu: PackContextMenuState) => void;
  setRenamePack: (pack: StickerPack | null) => void;
}) {
  const handleContextMenu = useCallback(
    (e: MouseEvent, pack: StickerPack) => {
      e.preventDefault();
      setContextMenu({ mouseX: e.clientX, mouseY: e.clientY, pack });
    },
    [setContextMenu],
  );
  const handleCloseMenu = useCallback(
    () => setContextMenu(null),
    [setContextMenu],
  );
  const handleRenameOpen = useCallback(() => {
    if (!contextMenu) return;
    setRenamePack(contextMenu.pack);
    handleCloseMenu();
  }, [contextMenu, handleCloseMenu, setRenamePack]);
  const runContextPackAction = useCallback(
    async (action: (pack: StickerPack) => Promise<void>) => {
      if (!contextMenu) return;
      const { pack } = contextMenu;
      handleCloseMenu();
      await action(pack);
    },
    [contextMenu, handleCloseMenu],
  );
  const handleDelete = useCallback(
    async () =>
      runContextPackAction(async (pack) => {
        await window.stickerSmith.packs.delete({ packId: pack.id });
        await refreshPacks();
      }),
    [refreshPacks, runContextPackAction],
  );
  const handleOpenStickers = useCallback(
    async () =>
      runContextPackAction(async (pack) => {
        await window.stickerSmith.stickers.revealInFolder({ packId: pack.id });
      }),
    [runContextPackAction],
  );
  const handleExportStickers = useCallback(
    async () =>
      runContextPackAction(async (pack) => {
        await window.stickerSmith.stickers.exportFolder({ packId: pack.id });
      }),
    [runContextPackAction],
  );

  return {
    handleContextMenu,
    handleCloseMenu,
    handleRenameOpen,
    handleDelete,
    handleOpenStickers,
    handleExportStickers,
  };
}

export function useLibraryModel({
  packs,
  telegramState,
  telegramSyncInProgress,

  selectedPackId,
  refreshDetails,
  refreshPacks,
  setSelectedPackId,
}: LibraryProps) {
  const groups = getLibraryPackGroups(packs);
  const { localPacks, telegramPacks, unsupportedTelegramPacks } = groups;
  const telegramSyncBusy =
    telegramSyncInProgress ||
    telegramPacks.some((pack) => pack.telegram?.syncState === "syncing");
  const telegramReady =
    telegramState?.status === "connected" && telegramState.authStep === "ready";
  const [contextMenu, setContextMenu] = useState<PackContextMenuState>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [renamePack, setRenamePack] = useState<StickerPack | null>(null);
  const [telegramDialogOpen, setTelegramDialogOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [stars, setStars] = useState(() => {
    try {
      const saved: unknown = JSON.parse(
        localStorage.getItem("starredPacks") ?? "[]",
      );
      if (Array.isArray(saved))
        return new Set(
          saved.filter((id): id is string => typeof id === "string"),
        );
    } catch {
      // The library also works without browser storage.
    }
    return new Set<string>();
  });
  function toggleStar(id: string) {
    const next = new Set(stars);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setStars(next);
    try {
      localStorage.setItem("starredPacks", JSON.stringify([...next]));
    } catch {
      // Keep the current session's stars if storage is unavailable.
    }
  }
  const [creating, setCreating] = useState(false);
  const compact = useMediaQuery("(max-width: 940px)");
  const [sidebarRequested, setSidebarRequested] = useState(true);
  const [inspectorPack, setInspectorPack] = useState<string | null>(null);
  const inspecting =
    compact && !!selectedPackId && inspectorPack === selectedPackId;
  const sidebarVisible = sidebarRequested && !inspecting;
  function setSidebarVisible(visible: boolean) {
    setSidebarRequested(visible);
    if (visible) setInspectorPack(null);
  }
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!selectedPackId) setSidebarVisible(true);
  }, [selectedPackId]);
  const [showUnsupportedTelegram, setShowUnsupportedTelegram] = useState(false);
  const [telegramMenuAnchor, setTelegramMenuAnchor] =
    useState<HTMLElement | null>(null);
  const local = filterPacks(localPacks, query, stars);
  const linked = filterPacks(
    showUnsupportedTelegram
      ? [...telegramPacks, ...unsupportedTelegramPacks]
      : telegramPacks,
    query,
    stars,
  );
  const contextHandlers = usePackContextHandlers({
    contextMenu,
    refreshPacks,
    setContextMenu,
    setRenamePack,
  });
  const handleCreate = async (name: string) => {
    const pack = await window.stickerSmith.packs.create({ name });
    await refreshPacks();
    setQuery("");
    setSelectedPackId(pack.id);
    setCreateDialogOpen(false);
  };
  const [batch, setBatch] = useState<ImportBatch>();
  const currentSelection = useRef(selectedPackId);
  const reviewAdded = useCallback((...args: Parameters<typeof importBatch>) => {
    if (currentSelection.current === args[0].pack.id)
      setBatch(importBatch(...args));
  }, []);
  useEffect(() => {
    if (batch && batch.details.pack.id !== selectedPackId) setBatch(undefined);
  }, [batch, selectedPackId]);
  currentSelection.current = selectedPackId;
  const importProject = async (folder: boolean) => {
    const before = selectedPackId;
    const result = await (folder
      ? window.stickerSmith.packs.createFromDirectory()
      : window.stickerSmith.packs.createFromFiles());
    if (result) {
      await refreshPacks();
      if (currentSelection.current === before) {
        setQuery("");
        setSelectedPackId(result.pack.id);
        setBatch(importBatch(result));
      }
    }
  };
  const handleRenameConfirm = async (name: string) => {
    if (!renamePack) return;
    await window.stickerSmith.packs.rename({ packId: renamePack.id, name });
    await refreshPacks();
    if (selectedPackId === renamePack.id) await refreshDetails(renamePack.id);
    setRenamePack(null);
  };

  return {
    batch,
    reviewAdded,
    closeBatch: () => setBatch(undefined),
    query,
    setQuery,
    ...groups,
    local,
    linked,
    stars,
    toggleStar,
    creating,
    setCreating,
    compactInspector: compact
      ? {
          open: inspecting,
          onChange: (open: boolean) =>
            setInspectorPack(open ? selectedPackId : null),
        }
      : undefined,
    sidebarVisible,
    setSidebarVisible,
    search,
    telegramManageLabel: telegramReady
      ? appTokens.copy.actions.manageTelegram
      : appTokens.copy.actions.connectTelegram,
    ...contextHandlers,

    contextMenu,
    createDialogOpen,

    handleCreate,
    handleImportDir: () => importProject(true),
    handleImportFiles: () => importProject(false),
    handleRenameConfirm,
    renamePack,

    setCreateDialogOpen,
    setRenamePack,
    setShowUnsupportedTelegram,
    setTelegramDialogOpen,
    setTelegramMenuAnchor,
    showUnsupportedTelegram,
    telegramDialogOpen,
    telegramMenuAnchor,
    telegramReady,
    telegramSyncBusy,
  };
}

export type LibraryModel = ReturnType<typeof useLibraryModel>;
