import { useState } from "react";
import { directAgents, directAgentSchema } from "@sticker-smith/shared";
import Tune from "@mui/icons-material/Tune";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import { useCommands } from "../CommandCenter";
import { emojiSettingsCommand, emojiSettingsLabel } from "../../../shortcuts";
import {
  readImportPreference,
  storeImportPreference,
  type ImportPreference,
} from "./importPreferences";
import { useAgentConnection } from "./usePersonalization";
import "./review.css";

export function EmojiSettingsCommand() {
  const [open, setOpen] = useState(false);
  useCommands("Workspace", [
    {
      label: emojiSettingsLabel,
      menuId: emojiSettingsCommand,
      run: () => setOpen(true),
    },
  ]);
  return open && <EmojiSettings onClose={() => setOpen(false)} />;
}

export function EmojiSettings({ onClose }: { onClose: () => void }) {
  const [choice, setChoice] = useState<ImportPreference>(readImportPreference);
  const [error, setError] = useState(false);
  const connection = useAgentConnection(true);
  const stale =
    choice.source === "mcp" &&
    (choice.connectionId !== connection?.connectionId || !connection.sampling);
  function save() {
    try {
      storeImportPreference(choice);
      onClose();
    } catch {
      setError(true);
    }
  }
  return (
    <Dialog
      open
      maxWidth={false}
      slotProps={{ paper: { className: "emoji-review emoji-settings" } }}
      onClose={onClose}
    >
      <DialogTitle>
        <Tune fontSize="small" />
        Emoji settings
      </DialogTitle>
      <DialogContent>
        <h2>Automatic emoji selection</h2>
        <p>
          Save the first match for each new sticker automatically in every pack.
          Click any emoji in the gallery to change it.
        </p>
        <div role="radiogroup" aria-label="Automatic emoji selection">
          <label>
            <input
              type="radio"
              name="after-import"
              checked={choice.source === "off"}
              onChange={() => setChoice({ source: "off" })}
            />
            <span>
              Off<small>Leave new stickers untagged.</small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="after-import"
              checked={choice.source === "local"}
              onChange={() => setChoice({ source: "local" })}
            />
            <span>
              Local model
              <small>
                Keep images on this device. Without an installed model, use
                filenames and saved preferences.
              </small>
            </span>
          </label>
          {directAgentSchema.options.map((source) => (
            <label key={source}>
              <input
                type="radio"
                name="after-import"
                checked={choice.source === source}
                onChange={() => setChoice({ source, sharePreviews: true })}
              />
              <span>
                {directAgents[source].label}
                <small>
                  Send previews to {directAgents[source].recipient} on every
                  import using your signed-in CLI and account allowance.
                </small>
              </span>
            </label>
          ))}
          <label>
            <input
              type="radio"
              name="after-import"
              disabled={!connection?.sampling}
              checked={choice.source === "mcp" && !stale}
              onChange={() =>
                connection?.sampling &&
                setChoice({
                  source: "mcp",
                  connectionId: connection.connectionId,
                  client: connection.client,
                })
              }
            />
            <span>
              MCP
              {connection && (
                <>
                  {" "}
                  · <bdi>{connection.client}</bdi>
                </>
              )}
              <small>
                {!connection
                  ? "Connect an MCP client with image sampling to use this option."
                  : !connection.sampling
                    ? "This client doesn’t support automatic sampling."
                    : "Automatically send previews of new stickers to this client for this connection. Its provider may receive the images and charge for usage."}
              </small>
            </span>
          </label>
        </div>
        {stale && (
          <Alert severity="info">
            The previous MCP connection ended. Select a source to resume
            automatic picks.
          </Alert>
        )}
        {error && (
          <Alert severity="error">
            Could not save settings on this device.
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={stale} onClick={save}>
          Save settings
        </Button>
      </DialogActions>
    </Dialog>
  );
}
