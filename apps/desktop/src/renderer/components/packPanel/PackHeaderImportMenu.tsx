import { useState, type MouseEvent } from "react";
import Tune from "@mui/icons-material/Tune";
import Divider from "@mui/material/Divider";
import { EmojiSettings } from "../emojiReview/EmojiSettings";
import AddIcon from "@mui/icons-material/Add";
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import CreateNewFolderIcon from "@mui/icons-material/CreateNewFolder";
import Button from "@mui/material/Button";
import ButtonGroup from "@mui/material/ButtonGroup";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import { shortcutLabel } from "../CommandCenter";
import { appTokens } from "../../../theme/appTokens";

export function PackHeaderImportMenu({
  disabled,
  onImportFiles,
  onImportDir,
}: {
  disabled: boolean;
  onImportFiles: () => void;
  onImportDir: () => void;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const open = Boolean(anchorEl);

  const handleOpen = (event: MouseEvent<HTMLElement>) => {
    setAnchorEl(event.currentTarget);
  };

  const handleClose = () => {
    setAnchorEl(null);
  };

  const handleAction = (action: () => void) => {
    handleClose();
    action();
  };

  return (
    <>
      <ButtonGroup
        size="small"
        variant="outlined"
        color="inherit"
        disabled={disabled}
        className="add-stickers"
      >
        <Button
          startIcon={<AddIcon sx={{ fontSize: appTokens.sizes.icon.action }} />}
          disabled={disabled}
          aria-label="Add stickers"
          title={"Add sticker files to this pack  " + shortcutLabel("o")}
          onClick={onImportFiles}
        >
          <span>Add stickers</span>
        </Button>
        <Button
          disabled={disabled}
          title="Import options"
          aria-label="Import options"
          aria-haspopup="menu"
          aria-expanded={open ? "true" : undefined}
          onClick={handleOpen}
          sx={{ minWidth: 0, p: "4px" }}
        >
          <ArrowDropDownIcon sx={{ fontSize: appTokens.sizes.icon.action }} />
        </Button>
      </ButtonGroup>
      <Menu
        anchorEl={anchorEl}
        open={open}
        onClose={handleClose}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          paper: {
            sx: {
              minWidth: 160,
              bgcolor: "background.paper",
              border: 1,
              borderColor: "divider",
              mt: 0.5,
            },
          },
        }}
      >
        <MenuItem onClick={() => handleAction(onImportFiles)} dense>
          <ListItemIcon>
            <AddIcon sx={{ fontSize: appTokens.sizes.icon.action }} />
          </ListItemIcon>
          <ListItemText>{appTokens.copy.actions.addFiles}</ListItemText>
        </MenuItem>
        <MenuItem onClick={() => handleAction(onImportDir)} dense>
          <ListItemIcon>
            <CreateNewFolderIcon
              sx={{ fontSize: appTokens.sizes.icon.action }}
            />
          </ListItemIcon>
          <ListItemText>{appTokens.copy.actions.addFolder}</ListItemText>
        </MenuItem>
        <Divider />
        <MenuItem
          dense
          onClick={() => handleAction(() => setSettingsOpen(true))}
        >
          <ListItemIcon>
            <Tune fontSize="small" />
          </ListItemIcon>
          <ListItemText>Emoji settings…</ListItemText>
        </MenuItem>
      </Menu>
      {settingsOpen && <EmojiSettings onClose={() => setSettingsOpen(false)} />}
    </>
  );
}
