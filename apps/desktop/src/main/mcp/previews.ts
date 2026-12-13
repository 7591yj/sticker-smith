import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { BackendCommand } from "../services/converter/types";
import type { validateOutputWithHash } from "../services/converter/validate";

const execute = promisify(execFile);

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
