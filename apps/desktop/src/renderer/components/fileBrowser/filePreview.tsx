import { useCallback, useEffect, useRef, useState } from "react";
import InsertDriveFileIcon from "@mui/icons-material/InsertDriveFile";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { appTokens } from "../../../theme/appTokens";
import { toFileUrl } from "../../utils/fileUrl";
import { getFileExtension, getLeafName } from "../../utils/pathDisplay";
import type { PreviewProps } from "./types";

const IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "bmp",
  "tiff",
]);
const VIDEO_EXTENSIONS = new Set(["mp4", "webm"]);

interface PlaceholderPreviewProps {
  label?: string;
}

interface MediaPreviewProps {
  fileUrl: string;
  filename: string;
}

interface GenericFilePreviewProps {
  extension: string;
}

function PlaceholderPreview({ label }: PlaceholderPreviewProps) {
  return (
    <Box
      sx={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        bgcolor: "action.hover",
        color: "text.secondary",
        textAlign: "center",
        px: 1,
      }}
    >
      <Typography
        variant="caption"
        sx={{ fontSize: appTokens.typography.fontSizes.caption }}
      >
        {label ?? "Waiting for Telegram media"}
      </Typography>
    </Box>
  );
}

function ImagePreview({ fileUrl, filename }: MediaPreviewProps) {
  return (
    <Box
      component="img"
      src={fileUrl}
      alt={filename}
      draggable={false}
      sx={{
        width: "100%",
        height: "100%",
        objectFit: "contain",
        display: "block",
      }}
    />
  );
}

let activePreview: (() => void) | undefined;

function VideoPreview({ fileUrl, filename }: MediaPreviewProps) {
  const [playing, setPlaying] = useState(false);
  const [visible, setVisible] = useState(
    typeof IntersectionObserver === "undefined",
  );
  const preview = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const stop = useCallback(() => {
    window.clearTimeout(timer.current);
    if (activePreview === stop) activePreview = undefined;
    setPlaying(false);
  }, []);
  const start = () => {
    activePreview?.();
    activePreview = stop;
    setPlaying(true);
  };
  useEffect(() => {
    if (!playing) return;
    document.addEventListener("visibilitychange", stop);
    return () => document.removeEventListener("visibilitychange", stop);
  }, [playing, stop]);
  useEffect(() => {
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            ([entry]) => {
              setVisible(Boolean(entry?.isIntersecting));
              if (!entry?.isIntersecting) stop();
            },
            { rootMargin: "160px" },
          );
    if (preview.current) observer?.observe(preview.current);
    return () => {
      observer?.disconnect();
      window.clearTimeout(timer.current);
      if (activePreview === stop) activePreview = undefined;
    };
  }, [stop]);
  const play = () => {
    window.clearTimeout(timer.current);
    if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      timer.current = window.setTimeout(() => {
        if (!document.hidden) start();
      }, 120);
    }
  };
  const style = {
    width: "100%",
    height: "100%",
    objectFit: "contain",
    display: "block",
  } as const;
  return (
    <div
      ref={preview}
      style={{ width: "100%", height: "100%" }}
      tabIndex={0}
      aria-label={`Preview ${filename}`}
      onPointerEnter={play}
      onPointerLeave={stop}
      onFocus={play}
      onBlur={stop}
      onKeyDown={(event) => {
        if (event.key === " ") {
          event.preventDefault();
          window.clearTimeout(timer.current);
          if (playing) stop();
          else start();
        }
      }}
    >
      {playing ? (
        <video
          style={style}
          src={fileUrl}
          draggable={false}
          muted
          autoPlay
          loop
          playsInline
        />
      ) : (
        <img
          style={style}
          src={visible ? `${fileUrl}&poster` : undefined}
          alt={filename}
          draggable={false}
          loading="lazy"
        />
      )}
    </div>
  );
}

function GenericFilePreview({ extension }: GenericFilePreviewProps) {
  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 0.5,
      }}
    >
      <InsertDriveFileIcon
        sx={{
          fontSize: appTokens.sizes.preview.fileTypeIcon,
          color: "text.disabled",
        }}
      />
      <Typography
        variant="caption"
        sx={{
          fontWeight: appTokens.typography.fontWeights.bold,
          textTransform: "uppercase",
          fontSize: appTokens.typography.fontSizes.assetKind,
          color: "text.secondary",
        }}
      >
        {extension || "file"}
      </Typography>
    </Box>
  );
}

export function FilePreview({
  absolutePath,
  relativePath,
  kind,
  downloadState,
  placeholderLabel,
}: PreviewProps) {
  const extension = (kind ?? getFileExtension(relativePath)).toLowerCase();

  if (downloadState && downloadState !== "ready") {
    return <PlaceholderPreview label={downloadState === "failed" ? "Media failed" : "Media unavailable"} />;
  }
  if (!absolutePath) return <PlaceholderPreview label={placeholderLabel} />;

  const fileUrl = toFileUrl(absolutePath);

  if (IMAGE_EXTENSIONS.has(extension)) {
    return (
      <ImagePreview fileUrl={fileUrl} filename={getLeafName(relativePath)} />
    );
  }

  if (VIDEO_EXTENSIONS.has(extension))
    return (
      <VideoPreview
        key={fileUrl}
        fileUrl={fileUrl}
        filename={getLeafName(relativePath)}
      />
    );

  return <GenericFilePreview extension={extension} />;
}
