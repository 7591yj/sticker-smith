import type { ExportProfile } from "@sticker-smith/shared";
import { validatePackFiles } from "./converter/validate";
import { shell } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";

import type { LibraryService } from "./library/service";
import { isWithinDirectory } from "../utils/fsUtils";

const execFileAsync = promisify(execFile);

async function commandExists(command: string) {
  try {
    await execFileAsync("sh", ["-c", `command -v ${command}`]);
    return true;
  } catch {
    return false;
  }
}

async function revealWithLinuxFileManager(
  targetPath: string,
  highlight: boolean,
) {
  const uri = pathToFileURL(targetPath).toString();
  const method = highlight ? "ShowItems" : "ShowFolders";

  if (await commandExists("dbus-send")) {
    await execFileAsync("dbus-send", [
      "--session",
      "--dest=org.freedesktop.FileManager1",
      "--type=method_call",
      "/org/freedesktop/FileManager1",
      `org.freedesktop.FileManager1.${method}`,
      `array:string:${uri}`,
      "string:",
    ]);
    return true;
  }

  if (await commandExists("gdbus")) {
    await execFileAsync("gdbus", [
      "call",
      "--session",
      "--dest",
      "org.freedesktop.FileManager1",
      "--object-path",
      "/org/freedesktop/FileManager1",
      "--method",
      `org.freedesktop.FileManager1.${method}`,
      `['${uri}']`,
      "",
    ]);
    return true;
  }

  return false;
}

export class ShellService {
  constructor(private readonly libraryService: LibraryService) {}

  private async revealFolder(folderPath: string) {
    await fs.mkdir(folderPath, { recursive: true });

    if (
      process.platform === "linux" &&
      (await revealWithLinuxFileManager(folderPath, false).catch(() => false))
    ) {
      return;
    }

    const openError = await shell.openPath(folderPath);
    if (openError) {
      throw new Error(openError);
    }
  }

  async revealSticker(input: { packId: string; relativePath?: string }) {
    const details = await this.libraryService.getPack(input.packId);
    if (input.relativePath) {
      const targetPath = path.join(
        details.pack.rootPath,
        "webm",
        input.relativePath,
      );
      await fs.access(targetPath);

      if (
        process.platform === "linux" &&
        (await revealWithLinuxFileManager(targetPath, true).catch(() => false))
      ) {
        return;
      }

      await shell.showItemInFolder(targetPath);
      return;
    }

    await this.revealFolder(path.join(details.pack.rootPath, "webm"));
  }

  async exportStickerFolder(input: {
    packId: string;
    destinationRoot: string;
    profile?: ExportProfile;
  }) {
    const details = await this.libraryService.getPack(input.packId);
    const stickerRoot = path.resolve(details.pack.rootPath, "webm");
    const destinationRoot = path.resolve(input.destinationRoot);
    const profile = input.profile ?? details.pack.exportProfile;
    const exportFolderName = profile?.folder || `${details.pack.slug}-webm`;
    const targetRoot = path.resolve(
      path.join(destinationRoot, exportFolderName),
    );

    await fs.mkdir(stickerRoot, { recursive: true });

    if (path.dirname(targetRoot) !== destinationRoot)
      throw Error("Choose a folder name inside the destination.");
    if (targetRoot === stickerRoot) {
      throw new Error("Destination matches the stickers folder.");
    }

    if (isWithinDirectory(targetRoot, stickerRoot)) {
      throw new Error("Destination cannot be inside the stickers folder.");
    }

    await validatePackFiles(details);
    await fs.mkdir(targetRoot);
    try {
      let index = 0;
      for (const sticker of details.stickers) {
        const cover =
          sticker.id === details.pack.iconStickerId && !sticker.telegram;
        const name = profile?.numbered
          ? cover
            ? "cover.webm"
            : `sticker-${String(++index).padStart(3, "0")}.webm`
          : sticker.relativePath;
        const target = path.join(targetRoot, name);
        const parent = path.dirname(target);
        if (parent !== targetRoot) await fs.mkdir(parent, { recursive: true });
        await fs.copyFile(
          sticker.absolutePath,
          target,
          fs.constants.COPYFILE_EXCL,
        );
      }
    } catch (error) {
      await fs.rm(targetRoot, { recursive: true, force: true });
      throw error;
    }

    if (input.profile && !details.pack.publication)
      await this.libraryService.saveExportProfile(input.packId, input.profile);
    return targetRoot;
  }
}
