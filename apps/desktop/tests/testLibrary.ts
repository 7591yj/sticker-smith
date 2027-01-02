import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, it, onTestFinished, vi } from "vitest";
import { SettingsService } from "../src/main/services/settingsService";
import { LibraryService } from "../src/main/services/library/service";

vi.mock("electron", () => ({
  shell: { showItemInFolder: vi.fn(), openPath: vi.fn().mockResolvedValue("") },
  app: {
    isPackaged: Boolean(process.env.STICKER_SMITH_BACKEND_DIR),
    getAppPath: () => process.cwd(),
    getPath: () => ".cache/test-profile",
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
});

export const tags = ["🙂", "👩‍💻", "❤️"];
export const mediaTest = it.skipIf(
  process.env.STICKER_SMITH_MEDIA_TESTS !== "1",
);

export async function createTestLibrary() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sticker-test-"));
  onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
  const settings = new SettingsService(root);
  const library = new LibraryService(settings);
  function generate(name: string, ...args: string[]) {
    const file = path.join(root, name);
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:size=512x288:rate=25",
      ...args,
      file,
    ]);
    return file;
  }

  return { root, settings, library, generate };
}
