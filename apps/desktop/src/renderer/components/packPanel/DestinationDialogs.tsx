import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  FormControlLabel,
  TextField,
  Typography,
} from "@mui/material";
import { exportProfileSchema, type StickerPack } from "@sticker-smith/shared";

export function PhoneDialog({
  pack,
  onClose,
}: {
  pack: StickerPack;
  onClose: () => void;
}) {
  const [status, setStatus] = useState("");
  const tg = pack.telegram;
  if (!tg) return null;
  const url = "https://t.me/addstickers/" + tg.shortName;
  return (
    <Dialog open maxWidth="xs" fullWidth onClose={onClose}>
      <DialogTitle>Open the published pack on your phone</DialogTitle>
      <DialogContent sx={{ textAlign: "center" }}>
        <QRCodeSVG
          value={url}
          size={220}
          marginSize={4}
          title="Published Telegram link"
        />
        <Typography sx={{ overflowWrap: "anywhere", my: 2 }}>{url}</Typography>
        {tg.lastPublishedAt && (
          <Typography variant="body2">
            Published {new Date(tg.lastPublishedAt).toLocaleString()}
          </Typography>
        )}
        <Typography variant="body2" color="text.secondary">
          Scan to open Telegram. Unpublished edits stay on this computer.
        </Typography>
        <Typography role="status">{status}</Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button
          variant="contained"
          onClick={() =>
            void navigator.clipboard.writeText(url).then(
              () => setStatus("Link copied"),
              () => setStatus("Select and copy the link above."),
            )
          }
        >
          Copy link
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function ExportDialog({
  pack,
  onClose,
  onRefresh,
}: {
  pack: StickerPack;
  onClose: () => void;
  onRefresh: () => Promise<unknown>;
}) {
  const [profile, setProfile] = useState(
    pack.exportProfile ?? { folder: "", numbered: true },
  );
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = exportProfileSchema.safeParse(profile).success;
  async function save() {
    setBusy(true);
    try {
      const folder = await window.stickerSmith.stickers.exportFolder({
        packId: pack.id,
        profile,
      });
      if (folder) {
        setSaved(folder);
        await onRefresh();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open maxWidth="xs" fullWidth onClose={busy ? undefined : onClose}>
      <DialogTitle>
        {saved ? "WebM files exported" : "Export WebM files"}
      </DialogTitle>
      <DialogContent>
        {saved ? (
          <Alert severity="success" sx={{ overflowWrap: "anywhere" }}>
            {saved}
          </Alert>
        ) : (
          <>
            <Typography color="text.secondary">
              Save a copy in a new folder. Export works offline and leaves
              Telegram unchanged.
            </Typography>
            <TextField
              fullWidth
              margin="normal"
              label="Folder name"
              placeholder={pack.slug + "-webm"}
              value={profile.folder}
              disabled={busy}
              error={!valid}
              helperText={
                valid
                  ? "Leave blank to use the pack folder name."
                  : "Choose a name without path separators or special characters."
              }
              onChange={(e) =>
                setProfile({ ...profile, folder: e.target.value })
              }
            />
            <FormControlLabel
              control={
                <Checkbox
                  checked={profile.numbered}
                  disabled={busy}
                  onChange={(e) =>
                    setProfile({ ...profile, numbered: e.target.checked })
                  }
                />
              }
              label="Number files in pack order"
            />
            <Box color="text.secondary">
              {profile.numbered
                ? "sticker-001.webm, sticker-002.webm…"
                : "Keep the current WebM filenames."}
            </Box>
          </>
        )}
        {error && <Alert severity="error">{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={onClose}>
          {saved ? "Done" : "Cancel"}
        </Button>
        {!saved && (
          <Button variant="contained" disabled={!valid || busy} onClick={save}>
            {busy ? "Exporting…" : "Choose destination"}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
