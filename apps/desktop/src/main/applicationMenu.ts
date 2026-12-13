import {
  BrowserWindow,
  Menu,
  ipcMain,
  type MenuItemConstructorOptions,
} from "electron";
import { workspaceShortcuts, type WorkspaceShortcut } from "../shortcuts";

function item(shortcut: WorkspaceShortcut) {
  const entry: MenuItemConstructorOptions = {
    label: workspaceShortcuts[shortcut],
    accelerator: "CmdOrCtrl+" + shortcut.toUpperCase(),
    click: (_, window) => {
      if (window instanceof BrowserWindow)
        window.webContents.send("workspace.command", shortcut);
    },
  };
  return entry;
}

export function installApplicationMenu() {
  // A text field owns native edit commands, including its own undo stack.
  ipcMain.on("workspace.textEdit", ({ sender }, shortcut: unknown) => {
    if (shortcut === "z") sender.undo();
    if (shortcut === "shift+z") sender.redo();
    if (shortcut === "a") sender.selectAll();
  });
  const mac = process.platform === "darwin";
  const separator = { type: "separator" } as const;
  const template: MenuItemConstructorOptions[] = [
    {
      label: "File",
      submenu: [
        item("n"),
        item("o"),
        item("shift+e"),
        separator,
        { role: mac ? "close" : "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        item("z"),
        item("shift+z"),
        separator,
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        item("a"),
        separator,
        item("e"),
        item("f"),
        item("shift+f"),
      ],
    },
    {
      label: "View",
      submenu: [
        item("k"),
        item("b"),
        item("i"),
        separator,
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        separator,
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
    { role: "help", submenu: [item("/")] },
  ];
  if (mac) template.unshift({ role: "appMenu" });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
