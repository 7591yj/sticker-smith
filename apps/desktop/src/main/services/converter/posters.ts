import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolveBackendCommand } from "./backendResolver";

const execute = promisify(execFile);
const cache = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();
const waiting: Array<() => void> = [];
let active = 0;
let tools: ReturnType<typeof resolveBackendCommand> | undefined;

async function renderPoster(file: string) {
  if (active >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
  else active++;
  try {
    tools ??= resolveBackendCommand().catch((error) => {
      tools = undefined;
      throw error;
    });
    const { env } = await tools;
    const { stdout } = await execute(
      env.STICKER_SMITH_FFMPEG || "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-threads",
        "1",
        "-c:v",
        "libvpx-vp9",
        "-i",
        file,
        "-frames:v",
        "1",
        "-vf",
        "scale=192:192:force_original_aspect_ratio=decrease",
        "-threads",
        "1",
        "-f",
        "image2pipe",
        "-c:v",
        "png",
        "pipe:1",
      ],
      { env, encoding: "buffer", timeout: 15000 },
    );
    if (!stdout.length) throw Error("No preview frame");
    return new Uint8Array(stdout);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

export function getPoster(file: string, version: string) {
  const key = `${file}:${version}`;
  const cached = cache.get(key);
  if (cached) return cached;
  if (cache.size >= 256) cache.delete(cache.keys().next().value ?? "");
  const result = renderPoster(file).catch((error) => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, result);
  return result;
}
