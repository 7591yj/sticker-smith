import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import type { AutoFillInput, StickerItem } from "@sticker-smith/shared";
import { FilePreview } from "../fileBrowser";

export function FillPreviews({ targets }: { targets: StickerItem[] }) {
  const count = targets.length;
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
      {targets.slice(0, 5).map((item) => (
        <Box
          key={item.id}
          title={item.originalFileName ?? item.relativePath}
          sx={{
            position: "relative",
            width: 64,
            height: 64,
            minWidth: 0,
            overflow: "hidden",
            borderRadius: 1,
            bgcolor: "background.default",
          }}
        >
          <FilePreview
            absolutePath={item.absolutePath}
            relativePath={item.relativePath}
            downloadState={item.downloadState}
          />
        </Box>
      ))}
      {count > 5 && <Typography variant="caption">+{count - 5}</Typography>}
    </Stack>
  );
}

export function FillLimit({
  limit,
  setLimit,
  disabled,
}: {
  limit: AutoFillInput["limit"];
  setLimit: (limit: AutoFillInput["limit"]) => void;
  disabled: boolean;
}) {
  return (
    <details>
      <Typography
        component="summary"
        variant="body2"
        sx={{ cursor: "pointer" }}
      >
        Emoji per sticker · {limit === 1 ? "First only" : `Up to ${limit}`}
      </Typography>
      <ToggleButtonGroup
        exclusive
        fullWidth
        size="small"
        sx={{ mt: 1 }}
        value={limit}
        disabled={disabled}
        aria-label="Emoji per sticker"
      >
        {([1, 2, 3] as const).map((n) => (
          <ToggleButton key={n} value={n} onClick={() => setLimit(n)}>
            {n === 1 ? "First only" : `Up to ${n}`}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </details>
  );
}
