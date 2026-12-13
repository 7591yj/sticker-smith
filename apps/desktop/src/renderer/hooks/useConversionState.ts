import { useCallback, useEffect, useState } from "react";
import type {
  ConversionJobEvent,
  StickerPackDetails,
} from "@sticker-smith/shared";
import type {
  ConversionFailureDialogState,
  ConversionFailureItem,
} from "../components/ConversionFailureDialog";
import { getLeafName } from "../utils/pathDisplay";

type UseConversionStateArgs = {
  latestDetailsRef: React.RefObject<StickerPackDetails | null>;
  refreshDetails: (packId: string) => Promise<StickerPackDetails>;
};

// Job totals survive trimming the diagnostic history. The main process queues jobs.
export function appendConversionEvent(
  history: ConversionJobEvent[],
  event: ConversionJobEvent,
) {
  if (event.type === "job_started") return [event];
  const last = history[0];
  if (last && event.jobId !== last.jobId) return history;
  const latest = {
    ...event,
    taskCount: last?.taskCount,
    successCount:
      event.successCount ??
      (last?.successCount ?? 0) + Number(event.type === "sticker_completed"),
    failureCount:
      event.failureCount ??
      (last?.failureCount ?? 0) + Number(event.type === "sticker_failed"),
  };
  return [latest, ...history.slice(0, 49)];
}

export function useConversionState({
  latestDetailsRef,
  refreshDetails,
}: UseConversionStateArgs) {
  const [conversionEvents, setEvents] = useState<ConversionJobEvent[]>([]);
  const [failureDialog, setFailureDialog] =
    useState<ConversionFailureDialogState | null>(null);
  const dismissFailureDialog = useCallback(() => setFailureDialog(null), []);

  useEffect(() => {
    // Jobs are serialized in the main process. Capture the selection once so
    // switching packs cannot change the names in a background failure report.
    let activeId: string | undefined;
    let source: StickerPackDetails | null = null;
    let failures: ConversionFailureItem[] = [];

    return window.stickerSmith.conversion.subscribe((event) => {
      if (event.type === "job_started") {
        activeId = event.jobId;
        source = latestDetailsRef.current;
        failures = [];
        setFailureDialog(null);
      }
      if (event.jobId !== activeId) return;
      setEvents((current) => appendConversionEvent(current, event));

      if (event.type === "sticker_failed") {
        const item = source?.stickers.find(
          (sticker) => sticker.id === event.stickerId,
        );
        failures.push({
          assetLabel:
            event.fileName ??
            (item && getLeafName(item.relativePath)) ??
            event.stickerId ??
            "Unknown file",
          error: event.error ?? "Conversion failed for an unknown reason.",
          mode: event.mode,
        });
      }
      if (event.type !== "job_finished") return;
      activeId = undefined;
      const packId = event.packId ?? source?.pack.id;
      if (packId && packId === latestDetailsRef.current?.pack.id)
        void refreshDetails(packId);

      const failureCount = event.failureCount ?? failures.length;
      if (failureCount) {
        setFailureDialog({
          packName: event.packName ?? source?.pack.name ?? null,
          successCount: event.successCount ?? 0,
          failureCount,
          failures: failures.length
            ? failures
            : [
                {
                  assetLabel: "Conversion job",
                  error:
                    "One or more files failed while stickers were being added.",
                },
              ],
        });
      }
      source = null;
    });
  }, [latestDetailsRef, refreshDetails]);

  return {
    conversionEvents,
    converting:
      conversionEvents.length > 0 &&
      conversionEvents[0]?.type !== "job_finished",
    dismissFailureDialog,
    failureDialog,
  };
}
