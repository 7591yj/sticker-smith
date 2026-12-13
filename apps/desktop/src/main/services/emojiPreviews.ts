import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { StickerPackDetails, StickerItem } from "@sticker-smith/shared";
import { isWithinDirectory } from "../utils/fsUtils";
import { resolveBackendCommand } from "./converter/backendResolver";
import type { BackendCommand } from "./converter/types";
import { validateOutputWithHash } from "./converter/validate";

const execute = promisify(execFile);

export async function validatedMedia(
  details: StickerPackDetails,
  item: StickerItem | undefined,
) {
  if (!item?.sha256 || (item.downloadState && item.downloadState !== "ready"))
    throw Error();
  const root = await fs.realpath(details.pack.rootPath);
  const file = await fs.realpath(item.absolutePath);
  if (!isWithinDirectory(file, path.join(root, "webm"))) throw Error();
  const mode =
    !item.telegram && item.id === details.pack.iconStickerId
      ? "icon"
      : "sticker";
  const backend = await resolveBackendCommand();
  const output = await validateOutputWithHash(file, mode, backend);
  if (output.sha256 !== item.sha256) throw Error();
  return { output, backend };
}

// Decode the same bytes that passed the hash check, never reopen a path.
export async function previewStrip(
  { buffer, frameCount }: Awaited<ReturnType<typeof validateOutputWithHash>>,
  { env }: BackendCommand,
) {
  const frames = [
    ...new Set([1, 3, 5].map((k) => Math.floor((frameCount * k) / 6))),
  ];
  const select = frames.map((i) => `eq(n\\,${i})`).join("+");
  const job = execute(
    env.STICKER_SMITH_FFMPEG || "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-threads",
      "1",
      "-c:v",
      "libvpx-vp9",
      "-i",
      "pipe:0",
      "-vf",
      `select=${select},scale=256:256:force_original_aspect_ratio=decrease,format=rgba,pad=256:256:(ow-iw)/2:(oh-ih)/2:color=black@0,tile=${frames.length}x1`,
      "-frames:v",
      "1",
      "-threads",
      "1",
      "-c:v",
      "png",
      "-f",
      "image2pipe",
      "pipe:1",
    ],
    { env, encoding: "buffer", timeout: 15000 },
  );
  job.child.stdin?.on("error", () => {}).end(buffer);
  const { stdout } = await job;
  if (!stdout.length) throw Error("No preview");
  return {
    type: "image" as const,
    mimeType: "image/png",
    data: stdout.toString("base64"),
  };
}
