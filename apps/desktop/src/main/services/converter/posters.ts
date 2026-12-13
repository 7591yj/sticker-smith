import { app } from "electron";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { resolveBackendCommand } from "./backendResolver";

const execute = promisify(execFile);
const MAX_MEMORY_CACHE = 1024;
const MAX_CONCURRENT = Math.min(8, Math.max(4, availableParallelism()));
const cache = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();
const waiting: Array<() => void> = [];
let active = 0;
let tools: ReturnType<typeof resolveBackendCommand> | undefined;
let diskCacheDirPromise: Promise<string | null> | undefined;

// 192px RGBA posters use at most about 150 KiB each. Trim on startup and
// amortize directory scans across subsequent writes. Only touch our own PNGs.
const MAX_DISK_POSTERS = 1024;
let writesUntilPrune = 0;
let pruning = Promise.resolve();

export async function prunePosters(dir: string, limit = MAX_DISK_POSTERS) {
  const names = (await fs.readdir(dir)).filter((name) =>
    /^[a-f0-9]{32}\.png$/.test(name),
  );
  if (names.length <= limit) return;
  const files = await Promise.all(
    names.map(async (name) => {
      const file = path.join(dir, name);
      const stat = await fs.stat(file).catch(() => null);
      return { file, time: stat?.mtimeMs ?? 0 };
    }),
  );
  files.sort((a, b) => b.time - a.time);
  await Promise.all(
    files.slice(limit).map(({ file }) => fs.rm(file, { force: true })),
  );
}

function schedulePrune(dir: string) {
  if (--writesUntilPrune > 0) return;
  writesUntilPrune = 64;
  pruning = pruning.then(() => prunePosters(dir)).catch(() => {});
}

function getDiskCacheDir(): Promise<string | null> {
  if (diskCacheDirPromise) return diskCacheDirPromise;
  diskCacheDirPromise = (async () => {
    try {
      if (typeof app?.getPath !== "function") return null;
      const dir = path.join(app.getPath("userData"), "poster-cache");
      await fs.mkdir(dir, { recursive: true });
      schedulePrune(dir);
      return dir;
    } catch {
      return null;
    }
  })();
  return diskCacheDirPromise;
}

function diskCacheFile(dir: string, key: string) {
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 32);
  return path.join(dir, `${hash}.png`);
}

function isPng(data: Uint8Array) {
  return (
    data.length > 8 &&
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47
  );
}

async function readDiskCache(
  key: string,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const dir = await getDiskCacheDir();
  if (!dir) return null;
  try {
    const buf = await fs.readFile(diskCacheFile(dir, key));
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    if (!isPng(bytes)) return null;
    return new Uint8Array(bytes);
  } catch {
    return null;
  }
}

async function writeDiskCache(key: string, data: Uint8Array) {
  const dir = await getDiskCacheDir();
  if (!dir) return;
  const target = diskCacheFile(dir, key);
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, target);
    schedulePrune(dir);
  } catch {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

async function renderPoster(file: string, key: string) {
  const fromDisk = await readDiskCache(key);
  if (fromDisk) return fromDisk;

  if (active >= MAX_CONCURRENT) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    active++;
  }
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
        "scale=192:192:force_original_aspect_ratio=decrease:flags=fast_bilinear",
        "-threads",
        "1",
        "-f",
        "image2pipe",
        "-c:v",
        "png",
        "-compression_level",
        "1",
        "pipe:1",
      ],
      { env, encoding: "buffer", timeout: 15000 },
    );
    if (!stdout.length) throw Error("No preview frame");
    const result = new Uint8Array(stdout);
    void writeDiskCache(key, result);
    return result;
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

export function getPoster(file: string, version: string) {
  const key = `${file}:${version}`;
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  if (cache.size >= MAX_MEMORY_CACHE) {
    cache.delete(cache.keys().next().value ?? "");
  }
  const result = renderPoster(file, key).catch((error) => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, result);
  return result;
}
