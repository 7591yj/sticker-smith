import os from "node:os";
import path from "node:path";
import type { App } from "electron";

function isWithin(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return (
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

// Electron may request its cookie encryption key before the first window loads.
// Only disposable development profiles should ever get a mock keychain.
export function configureTestKeychain(
  app: Pick<App, "isPackaged" | "commandLine">,
) {
  if (os.platform() !== "darwin" || app.isPackaged) return false;

  const { commandLine } = app;
  if (commandLine.hasSwitch("use-mock-keychain")) return true;

  const home = os.homedir();
  const profile = commandLine.getSwitchValue("user-data-dir");
  if (
    !path.isAbsolute(home) ||
    !isWithin(os.tmpdir(), home) ||
    path.resolve(home) === path.resolve(os.userInfo().homedir) ||
    !path.isAbsolute(profile) ||
    !isWithin(home, profile)
  ) {
    return false;
  }

  commandLine.appendSwitch("use-mock-keychain");
  return true;
}
