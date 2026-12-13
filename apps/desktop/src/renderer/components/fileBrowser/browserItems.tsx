import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { appTokens } from "../../../theme/appTokens";
import { browserMetadataRowSx } from "../browserStyles";
import { BrowserItemFrame } from "./browserItemFrame";
import type { BrowserItemProps } from "./types";

const galleryFrameSx = {
  borderRadius: appTokens.shape.radius.card,
  overflow: "hidden",
  contentVisibility: "auto",
  containIntrinsicSize: "96px 132px",
} as const;

const galleryPreviewSx = {
  aspectRatio: appTokens.sizes.preview.aspectRatio,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  bgcolor: "background.paper",
  position: "relative",
} as const;

const galleryOverlaySx = {
  position: "absolute",
  top: 3.5,
  left: 3.5,
  zIndex: 1,
  display: "flex",
} as const;

const galleryFooterSx = { px: 1, py: 0.9 } as const;

export function BrowserGalleryCard({
  title,
  label,
  isPinned = false,
  preview,
  metadata,
  overlay,
  ...frameProps
}: BrowserItemProps) {
  return (
    <BrowserItemFrame
      {...frameProps}
      title={title}
      isPinned={isPinned}
      frameSx={galleryFrameSx}
    >
      <Box sx={galleryPreviewSx}>
        {preview}
        {overlay ? <Box sx={galleryOverlaySx}>{overlay}</Box> : null}
      </Box>
      <Box sx={galleryFooterSx}>
        {label != null && label !== "" ? (
          <Box
            sx={{ display: "flex", alignItems: "center", gap: 0.5, mb: 0.5 }}
          >
            <Typography
              variant="body2"
              noWrap
              title={title}
              sx={{
                flex: 1,
                minWidth: 0,
                fontSize: appTokens.typography.fontSizes.bodyCompact,
                pr: isPinned ? 2.25 : 0,
              }}
            >
              {label}
            </Typography>
          </Box>
        ) : null}
        <Box sx={browserMetadataRowSx}>{metadata}</Box>
      </Box>
    </BrowserItemFrame>
  );
}
