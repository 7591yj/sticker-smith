// The native menu and the in-app keyboard guide share command names and keys.
export const workspaceShortcuts = {
  n: "New pack",
  o: "Add stickers",
  "shift+e": "Export WebM",
  z: "Undo",
  "shift+z": "Redo",
  a: "Select all",
  e: "Edit emoji",
  f: "Find sticker",
  "shift+f": "Find pack",
  k: "Search commands and packs",
  b: "Toggle sidebar",
  i: "Toggle inspector",
  "/": "Keyboard shortcuts",
} as const;
export const emojiSettingsCommand = "emoji-settings";
export const emojiSettingsLabel = "Emoji settings";
export const agentCommand = "agent";
export const agentLabel = (connected: boolean) =>
  connected ? "Agent access" : "Connect agent";

export type WorkspaceShortcut = keyof typeof workspaceShortcuts;
