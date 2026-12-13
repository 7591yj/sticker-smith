import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { StickerPack, StickerPackDetails } from "@sticker-smith/shared";

type PackDetailsState = StickerPackDetails | null;
type PackListState = StickerPack[];
type SetDetails = Dispatch<SetStateAction<PackDetailsState>>;

type PackListSelection = {
  packs: PackListState;
  refreshPacks: () => Promise<PackListState>;
  selectedPackId: string | null;
  setSelectedPackId: Dispatch<SetStateAction<string | null>>;
};

type PackDetailsSelection = {
  details: PackDetailsState;
  latestDetailsRef: MutableRefObject<PackDetailsState>;
  refreshDetails: (packId: string) => Promise<StickerPackDetails>;
  refreshDetailsSafely: (packId: string) => Promise<PackDetailsState>;
  setDetails: SetDetails;
};

function useLatestDetailsRef(details: PackDetailsState) {
  const latestDetailsRef = useRef<PackDetailsState>(null);

  useEffect(() => {
    latestDetailsRef.current = details;
  }, [details]);

  return latestDetailsRef;
}

function usePackListSelection(): PackListSelection {
  const [packs, setPacks] = useState<PackListState>([]);
  const [selectedPackId, setSelectedPackId] = useState<string | null>(null);

  const restored = useRef(false);
  useEffect(() => {
    if (!selectedPackId) return;
    try {
      localStorage.setItem("lastPackId", selectedPackId);
    } catch {
      // Selection remains available for this window.
    }
  }, [selectedPackId]);

  const refreshPacks = useCallback(async () => {
    const next = await window.stickerSmith.packs.list();
    setPacks(next);
    let previous: string | null = null;
    if (!restored.current && next.length) {
      restored.current = true;
      try {
        previous = localStorage.getItem("lastPackId");
      } catch {
        // A new session can start without a previous selection.
      }
    }
    setSelectedPackId((current) => {
      if (current)
        return next.some((pack) => pack.id === current) ? current : null;
      return (
        next.find(
          (pack) =>
            pack.id === previous && pack.telegram?.syncState !== "unsupported",
        )?.id ?? null
      );
    });
    return next;
  }, []);

  useEffect(() => {
    void refreshPacks();
  }, [refreshPacks]);

  return { packs, refreshPacks, selectedPackId, setSelectedPackId };
}

function usePackDetailsSelection(
  selectedPackId: string | null,
  refreshPacks: () => Promise<PackListState>,
): PackDetailsSelection {
  const [loaded, commit] = useState<PackDetailsState>(null);
  const selected = useRef(selectedPackId);
  selected.current = selectedPackId;
  const details = loaded?.pack.id === selectedPackId ? loaded : null;
  const setDetails = useCallback<SetDetails>((action) => {
    commit((current) => {
      const next = typeof action === "function" ? action(current) : action;
      return next && next.pack.id !== selected.current ? current : next;
    });
  }, []);
  const latestDetailsRef = useLatestDetailsRef(details);

  const refreshDetails = useCallback(async (packId: string) => {
    const next = await window.stickerSmith.packs.get(packId);
    setDetails(next);
    return next;
  }, []);

  const refreshDetailsSafely = useCallback(
    async (packId: string) => {
      try {
        return await refreshDetails(packId);
      } catch {
        if (selected.current === packId) setDetails(null);
        await refreshPacks();
        return null;
      }
    },
    [refreshDetails, refreshPacks],
  );

  return {
    details,
    latestDetailsRef,
    refreshDetails,
    refreshDetailsSafely,
    setDetails,
  };
}

function useSelectedPackDetails(
  selectedPackId: string | null,
  refreshPacks: () => Promise<PackListState>,
  setDetails: SetDetails,
) {
  useEffect(() => {
    let active = true;

    if (!selectedPackId) {
      setDetails(null);
      return;
    }

    void window.stickerSmith.packs
      .get(selectedPackId)
      .then((nextDetails) => {
        if (active) {
          setDetails(nextDetails);
        }
      })
      .catch(() => {
        if (!active) {
          return;
        }
        setDetails(null);
        void refreshPacks();
      });

    return () => {
      active = false;
    };
  }, [refreshPacks, selectedPackId, setDetails]);
}

export function usePackSelection() {
  const { packs, refreshPacks, selectedPackId, setSelectedPackId } =
    usePackListSelection();
  const {
    details,
    latestDetailsRef,
    refreshDetails,
    refreshDetailsSafely,
    setDetails,
  } = usePackDetailsSelection(selectedPackId, refreshPacks);

  useSelectedPackDetails(selectedPackId, refreshPacks, setDetails);
  useEffect(() => window.stickerSmith.review?.subscribe(packId => {
    if (!packId) return;
    void refreshPacks();
    if (packId === selectedPackId) void refreshDetailsSafely(packId);
  }), [selectedPackId, refreshPacks, refreshDetailsSafely]);

  return {
    details,
    latestDetailsRef,
    packs,
    refreshDetails,
    refreshDetailsSafely,
    refreshPacks,
    selectedPackId,
    setDetails,
    setSelectedPackId,
  };
}
