import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import {
  webmProbeSchema,
  type ConversionMode,
  type StickerPackDetails,
} from "@sticker-smith/shared";
import { sha256ForFile } from "../../utils/fsUtils";
import { hasWebmHeader } from "./webmHeader";
import { resolveBackendCommand } from "./backendResolver";
import type { BackendCommand } from "./types";

const execute = promisify(execFile);
const verified = new Map<string, string>();

export async function validateOutput(
  file: string,
  mode: ConversionMode,
  backend: BackendCommand,
  source?: string,
) {
  const stat = await fs.stat(file);
  const stamp = `${mode}:${stat.ino}:${stat.ctimeMs}:${stat.size}`;
  if (
    !stat.isFile() ||
    !stat.size ||
    stat.size > (mode === "icon" ? 32 : 256) * 1024
  )
    throw Error("Empty or oversized output");
  if (!source && verified.get(file) === stamp) return stat.size;
  const { stdout, stderr } = await execute(
    backend.env.STICKER_SMITH_FFPROBE || "ffprobe",
    [
      "-v",
      "error",
      "-count_frames",
      "-show_entries",
      "stream=codec_name,width,height,avg_frame_rate,nb_read_frames:format=format_name,duration",
      "-of",
      "json",
      file,
    ],
    { env: backend.env, timeout: 20000 },
  );
  const parsed = webmProbeSchema.safeParse(JSON.parse(stdout));
  if (!parsed.success || !(await hasWebmHeader(file)))
    throw Error("Expected a silent, decodable WebM file");
  const {
    format,
    streams: [video],
  } = parsed.data;
  if (!video) throw Error("Video stream missing");
  const [numerator, denominator] = String(video.avg_frame_rate)
    .split("/")
    .map(Number);
  const fps = numerator / denominator;
  const dimensions =
    mode === "icon"
      ? video.width === 100 && video.height === 100
      : Math.max(video.width, video.height) === 512;
  if (
    stderr.trim() ||
    !format.format_name.split(",").includes("webm") ||
    video.codec_name !== "vp9" ||
    !dimensions ||
    !(fps > 0 && fps <= 30) ||
    video.nb_read_frames > 90 ||
    format.duration > 3
  )
    throw Error(
      "Expected a decodable, silent Telegram VP9 WebM with valid dimensions, frame rate and duration",
    );
  // Only a single-frame result needs a source check. Bound it even for long videos.
  if (
    source &&
    video.nb_read_frames === 1 &&
    /\.(gif|png|webp|mp4|webm)$/i.test(source)
  ) {
    const input = await execute(
      backend.env.STICKER_SMITH_FFPROBE || "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-read_intervals",
        "%+#2",
        "-count_frames",
        "-show_entries",
        "stream=nb_read_frames",
        "-of",
        "csv=p=0",
        source,
      ],
      { env: backend.env, timeout: 20000 },
    );
    if (input.stderr.trim() || Number(input.stdout) !== 1)
      throw Error(
        "Could not confirm that the original was a still image. Check the animation before retrying.",
      );
  }
  if (verified.size >= 512) verified.delete(verified.keys().next().value ?? "");
  verified.set(file, stamp);
  return stat.size;
}

export async function validatePackFiles(details: StickerPackDetails) {
  const backend = await resolveBackendCommand();
  for (let start = 0; start < details.stickers.length; start += 2) {
    await Promise.all(
      details.stickers.slice(start, start + 2).map(async (sticker) => {
        try {
          if (sticker.downloadState && sticker.downloadState !== "ready")
            throw Error("File is unavailable");
          await validateOutput(
            sticker.absolutePath,
            !sticker.telegram && sticker.id === details.pack.iconStickerId
              ? "icon"
              : "sticker",
            backend,
          );
          if (
            !sticker.sha256 ||
            sticker.sha256 !== (await sha256ForFile(sticker.absolutePath))
          )
            throw Error("File has changed since import");
        } catch (error) {
          throw Error(
            `${sticker.originalFileName ?? sticker.relativePath} needs repair. ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }),
    );
  }
}
