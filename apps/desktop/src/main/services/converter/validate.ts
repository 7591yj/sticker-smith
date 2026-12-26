import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import {
  webmProbeSchema,
  type ConversionMode,
  type StickerItem,
  type StickerPackDetails,
} from "@sticker-smith/shared";
import { createHash } from "node:crypto";
import { isWebmHeader } from "./webmHeader";
import { checkSingleFrameSourceFast, inspectWebmBuffer } from "./webmInspect";
import { resolveBackendCommand } from "./backendResolver";
import type { BackendCommand } from "./types";

const execute = promisify(execFile);
const verified = new Map<string, Promise<number>>();
const MAX_VERIFIED_CACHE = 2048;
const waiting: Array<() => void> = [];
let active = 0;

// Feed the exact bytes we hashed to both tools, even if the path changes.
async function inspectWithTool(
  command: string,
  args: string[],
  buffer: Buffer,
  env: NodeJS.ProcessEnv,
) {
  const running = execute(command, args, { env, timeout: 20000 });
  // A decoder rejecting a malformed file may close stdin early.
  running.child.stdin?.on("error", () => {}).end(buffer);
  const result = await running.catch(() => null);
  if (!result || result.stderr.trim()) throw Error("Could not decode WebM");
  return result.stdout;
}

function validDimensions(mode: ConversionMode, width: number, height: number) {
  return mode === "icon"
    ? width === 100 && height === 100
    : Math.max(width, height) === 512;
}

async function verifySingleFrameSource(
  source: string,
  backend: BackendCommand,
) {
  const fast = await checkSingleFrameSourceFast(source).catch(() => null);
  if (fast === true) return;
  if (fast === false) {
    throw Error(
      "Could not confirm that the original was a still image. Check the animation before retrying.",
    );
  }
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

export async function validateOutputWithHash(
  output: string | StickerItem,
  mode: ConversionMode,
  backend: BackendCommand,
  source?: string,
) {
  const file = typeof output === "string" ? output : output.absolutePath;
  const sticker = typeof output === "string" ? undefined : output;
  const readError = (error: unknown) => {
    throw sticker ? Error("File is unavailable") : error;
  };
  const stat = await fs.stat(file).catch(readError);
  if (
    sticker &&
    (!stat.isFile() || !sticker.sha256 || sticker.sizeBytes !== stat.size)
  )
    throw Error("File is unavailable");
  if (
    !stat.isFile() ||
    !stat.size ||
    stat.size > (mode === "icon" ? 32 : 256) * 1024
  )
    throw Error("Empty or oversized output");
  const buffer = await fs.readFile(file).catch(readError);
  if (
    sticker &&
    !sticker.telegram &&
    !sticker.sourceRelativePath &&
    !isWebmHeader(buffer)
  )
    throw Error("File is unavailable");
  if (buffer.length !== stat.size)
    throw Error("File changed during validation");
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  const key = `${mode}:${sha256}`;
  let check = verified.get(key);
  if (!check) {
    if (verified.size >= MAX_VERIFIED_CACHE)
      verified.delete(verified.keys().next().value!);
    check = verifyBytes(buffer, mode, backend).catch((error) => {
      if (verified.get(key) === check) verified.delete(key);
      throw error;
    });
    verified.set(key, check);
  }
  const frameCount = await check;
  // The same output can be valid for a still and wrong for an animated source.
  if (
    source &&
    frameCount === 1 &&
    /\.(gif|png|webp|mp4|webm)$/i.test(source)
  ) {
    await verifySingleFrameSource(source, backend);
  }
  return { sizeBytes: buffer.length, sha256, buffer, frameCount };
}

async function verifyBytes(
  buffer: Buffer,
  mode: ConversionMode,
  backend: BackendCommand,
) {
  if (active >= 4) await new Promise<void>((resolve) => waiting.push(resolve));
  else active++;
  try {
    const { env } = backend;
    const inspected = inspectWebmBuffer(buffer);
    if (inspected.status === "invalid") {
      throw Error(
        "Expected a decodable, silent Telegram VP9 WebM with valid dimensions, frame rate and duration",
      );
    }

    let frameCount: number;

    if (inspected.status === "ok") {
      if (
        !validDimensions(mode, inspected.width, inspected.height) ||
        !(inspected.fps > 0 && inspected.fps <= 30) ||
        inspected.frameCount > 90 ||
        inspected.durationSeconds > 3
      ) {
        throw Error(
          "Expected a decodable, silent Telegram VP9 WebM with valid dimensions, frame rate and duration",
        );
      }
      frameCount = inspected.frameCount;
    } else {
      const stdout = await inspectWithTool(
        backend.env.STICKER_SMITH_FFPROBE || "ffprobe",
        [
          "-v",
          "error",
          "-threads",
          "1",
          "-count_frames",
          "-show_entries",
          "stream=codec_name,width,height,avg_frame_rate,nb_read_frames:format=format_name,duration",
          "-of",
          "json",
          "pipe:0",
        ],
        buffer,
        env,
      );
      const parsed = webmProbeSchema.safeParse(JSON.parse(stdout));
      if (!parsed.success || !isWebmHeader(buffer))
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
      if (
        !format.format_name.split(",").includes("webm") ||
        video.codec_name !== "vp9" ||
        !validDimensions(mode, video.width, video.height) ||
        !(fps > 0 && fps <= 30) ||
        video.nb_read_frames > 90 ||
        format.duration > 3
      )
        throw Error(
          "Expected a decodable, silent Telegram VP9 WebM with valid dimensions, frame rate and duration",
        );
      frameCount = video.nb_read_frames;
    }

    // Header checks cannot detect a damaged compressed frame or alpha plane.
    const progress = await inspectWithTool(
      env.STICKER_SMITH_FFMPEG || "ffmpeg",
      [
        "-v",
        "error",
        "-xerror",
        "-abort_on",
        "empty_output",
        "-threads",
        "1",
        "-c:v",
        "libvpx-vp9",
        "-i",
        "pipe:0",
        "-map",
        "0:v:0",
        "-threads",
        "1",
        "-frames:v",
        "91",
        "-fps_mode",
        "passthrough",
        "-progress",
        "pipe:1",
        "-f",
        "null",
        "-",
      ],
      buffer,
      env,
    );
    const decoded = Number(
      [...progress.matchAll(/^frame=(\d+)/gm)].at(-1)?.[1],
    );
    if (decoded !== frameCount) throw Error("Could not decode all WebM frames");
    return decoded;
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

export async function validateOutput(
  file: string,
  mode: ConversionMode,
  backend: BackendCommand,
  source?: string,
) {
  const { sizeBytes } = await validateOutputWithHash(
    file,
    mode,
    backend,
    source,
  );
  return sizeBytes;
}

export async function validatePackFiles(details: StickerPackDetails) {
  const backend = await resolveBackendCommand();
  const concurrency = 16;
  let nextIndex = 0;
  let failed = false;
  async function worker() {
    while (!failed && nextIndex < details.stickers.length) {
      const sticker = details.stickers[nextIndex++]!;
      try {
        if (sticker.downloadState && sticker.downloadState !== "ready")
          throw Error("File is unavailable");
        const { sha256 } = await validateOutputWithHash(
          sticker,
          !sticker.telegram && sticker.id === details.pack.iconStickerId
            ? "icon"
            : "sticker",
          backend,
        );
        if (sticker.sha256 !== sha256)
          throw Error("File has changed since import");
      } catch (error) {
        failed = true;
        throw Error(
          `${sticker.originalFileName ?? sticker.relativePath} needs repair. ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, details.stickers.length) }, () =>
      worker(),
    ),
  );
}
