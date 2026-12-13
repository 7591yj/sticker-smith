import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ConversionTask } from "@sticker-smith/shared";
import type { BackendCommand } from "./types";

const execute = promisify(execFile);

// Use the bundled tools and the same staged output validation as batch imports.
export async function encodeTrim(
  task: ConversionTask,
  { env }: BackendCommand,
) {
  if (!task.trim || task.mode !== "sticker")
    throw Error("Select a video sticker.");
  const { start, end } = task.trim;
  const decoder: string[] = [];
  if (/\.webm$/i.test(task.sourcePath)) {
    const { stdout } = await execute(
      env.STICKER_SMITH_FFPROBE || "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=codec_name",
        "-of",
        "csv=p=0",
        task.sourcePath,
      ],
      { env, timeout: 20000 },
    );
    if (stdout.trim() === "vp9") decoder.push("-c:v", "libvpx-vp9");
    if (stdout.trim() === "vp8") decoder.push("-c:v", "libvpx");
  }
  await execute(
    env.STICKER_SMITH_FFMPEG || "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-xerror",
      ...decoder,
      "-ss",
      String(start),
      "-i",
      task.sourcePath,
      "-map",
      "0:v:0",
      "-t",
      String(end - start),
      "-an",
      "-vf",
      "scale='if(gte(iw,ih),512,-1)':'if(gte(iw,ih),-1,512)':flags=lanczos,setsar=1,fps=30",
      "-c:v",
      "libvpx-vp9",
      "-pix_fmt",
      "yuva420p",
      "-b:v",
      "256k",
      "-crf",
      "30",
      "-cpu-used",
      "4",
      "-threads",
      "2",
      task.outputPath,
    ],
    { env, timeout: 60000 },
  );
}
