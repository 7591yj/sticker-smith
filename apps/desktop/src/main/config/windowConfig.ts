// Keep in sync with appTokens.layout.window and appTokens.colors when values change.
export const windowConfig = {
  width: 1600,
  height: 980,
  minWidth: 860,
  minHeight: 610,
  backgroundColor: "#242528",
} as const;

// Keep in sync with appTokens.copy when labels change.
export const mainProcessDialogStrings = {
  exportDialogTitle: "Export",
  exportFolderButtonLabel: "Copy Folder Here",
} as const;
