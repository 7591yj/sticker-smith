import { useId, useState } from "react";
import { directAgents, directAgentSchema } from "@sticker-smith/shared";
import ComputerOutlined from "@mui/icons-material/ComputerOutlined";
import CloudUploadOutlined from "@mui/icons-material/CloudUploadOutlined";
import BlockOutlined from "@mui/icons-material/BlockOutlined";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Tooltip from "@mui/material/Tooltip";
import { useCommands } from "../CommandCenter";
import { emojiSettingsLabel } from "../../../shortcuts";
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
      shortcut: ",",
      run: () => setOpen(true),
    },
  ]);
  return open && <EmojiSettings onClose={() => setOpen(false)} />;
}

export function EmojiSettings({ onClose }: { onClose: () => void }) {
  const [choice, setChoice] = useState<ImportPreference>(readImportPreference);
  const description = useId();
  const [error, setError] = useState(false);
  const connection = useAgentConnection(true);
  const stale =
    choice.source === "mcp" &&
    (choice.connectionId !== connection?.connectionId || !connection.sampling);
  const sources = [
    { source: "off", label: "Off" },
    { source: "local", label: "Local model" },
    ...directAgentSchema.options.map((source) => ({
      source,
      label: directAgents[source].label,
    })),
    { source: "mcp", label: "MCP" },
  ] as const;

  function select(source: ImportPreference["source"]) {
    if (source === "mcp") {
      if (connection?.sampling)
        setChoice({
          source,
          connectionId: connection.connectionId,
          client: connection.client,
        });
    } else if (source === "off" || source === "local") {
      setChoice({ source });
    } else {
      setChoice({ source, sharePreviews: true });
    }
  }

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
        <span className="app-monogram" aria-hidden="true">
          St
        </span>
        Settings
        <span className="review-count">All packs on this device</span>
      </DialogTitle>
      <DialogContent>
        <div className="import-options">
          <div role="radiogroup" aria-label="Automatic emoji selection">
            {sources.map(({ source, label }) => {
              const unavailable = source === "mcp" && !connection?.sampling;
              return (
                <label key={source}>
                  <input
                    type="radio"
                    name="after-import"
                    value={source}
                    disabled={unavailable}
                    checked={choice.source === source && !stale}
                    onChange={() => select(source)}
                  />
                  {label}
                  {unavailable && (
                    <Tooltip
                      describeChild
                      placement="top"
                      title={
                        connection
                          ? "This MCP client doesn’t support image sampling."
                          : "Choose Connect agent in the app menu and connect a client that supports image sampling."
                      }
                    >
                      <small tabIndex={0}>
                        {connection ? "Unavailable" : "Offline"}
                      </small>
                    </Tooltip>
                  )}
                </label>
              );
            })}
          </div>
          <section
            className="import-detail"
            aria-live="polite"
            id={description}
          >
            <h3>Automatic emoji on import</h3>
            {stale ? (
              <p>
                The previous MCP connection ended. Select a source to resume
                automatic picks or choose Off.
              </p>
            ) : choice.source === "off" ? (
              <p>
                New stickers stay untagged. Click <strong>+ Emoji</strong> in
                the gallery to add one, or choose a source for future imports.
              </p>
            ) : (
              <p>
                Sticker Smith adds the first match to each new, untagged
                sticker. Click any emoji in the gallery to change it.
              </p>
            )}
            <div className="import-sharing">
              {choice.source === "off" || stale ? (
                <>
                  <BlockOutlined />
                  <span>No previews are shared on import.</span>
                </>
              ) : choice.source === "local" ? (
                <>
                  <ComputerOutlined />
                  <span>
                    Images stay on this device. Without a local model, Sticker
                    Smith uses filenames and saved preferences.
                  </span>
                </>
              ) : choice.source === "mcp" ? (
                <>
                  <CloudUploadOutlined />
                  <span>
                    Each import sends previews to <bdi>{choice.client}</bdi> for
                    this connection only. Its provider may receive the images
                    and charge for usage.
                  </span>
                </>
              ) : (
                <>
                  <CloudUploadOutlined />
                  <span>
                    Every import sends previews to{" "}
                    <strong>{directAgents[choice.source].recipient}</strong>{" "}
                    through your signed-in {directAgents[choice.source].label}{" "}
                    CLI and uses your account allowance.
                  </span>
                </>
              )}
            </div>
          </section>
        </div>
        {error && (
          <Alert severity="error">
            Could not save settings on this device.
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          aria-describedby={description}
          disabled={stale}
          onClick={save}
        >
          Save settings
        </Button>
      </DialogActions>
    </Dialog>
  );
}
