import { spawn } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import {
  conversionJobEventSchema,
  type ConversionJobRequest,
  type ConversionTask,
} from "@sticker-smith/shared";
import type { BackendCommand } from "./types";

type StickerEvent = Extract<
  ReturnType<typeof conversionJobEventSchema.parse>,
  { stickerId: string }
>;

export async function runConversionBackendProcess({
  backend,
  request,
  onEvent,
}: {
  backend: BackendCommand;
  request: ConversionJobRequest;
  onEvent: (task: ConversionTask, event: StickerEvent) => Promise<void>;
}) {
  const tasks = new Map(request.tasks.map((task) => [task.stickerId, task]));
  const root = path.resolve(request.outputRoot);
  for (const task of tasks.values()) {
    if (
      path.dirname(path.resolve(task.outputPath)) !== root ||
      !task.outputPath.endsWith(".webm")
    )
      throw Error("Expected a WebM file in the staging directory.");
  }

  const child = spawn(backend.command, backend.args, {
    cwd: backend.cwd,
    env: backend.env,
  });
  let stderr = "";
  let failure: Error | undefined;
  const abort = (error: Error) => {
    failure ??= error;
    if (child.pid && !child.killed) child.kill();
    lines.close();
    child.stdout.destroy();
    child.stderr.destroy();
  };
  const timeout = setTimeout(
    () => abort(Error("Conversion timed out after ten minutes.")),
    600_000,
  );
  child.on("error", abort);
  child.stdin.on("error", abort);
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr += chunk;
  });
  const closed = new Promise<void>((resolve) =>
    child.once("close", () => resolve()),
  );
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  try {
    child.stdin.end(JSON.stringify(request));
    // readline handles split UTF-8 sequences and the last line without a newline.
    for await (const line of lines) {
      timeout.refresh();
      if (!line.trim()) continue;
      const event = conversionJobEventSchema.parse(JSON.parse(line));
      if (event.jobId !== request.jobId)
        throw Error("Unexpected conversion job ID.");
      if (!("stickerId" in event)) continue;
      const task = tasks.get(event.stickerId);
      if (
        !task ||
        task.mode !== event.mode ||
        (event.type === "sticker_completed" &&
          path.resolve(event.outputPath) !== task.outputPath)
      )
        throw Error(`Unexpected conversion output for ${event.stickerId}.`);
      if (event.type !== "sticker_started") tasks.delete(event.stickerId);
      await onEvent(task, event);
    }
    await closed;
    if (failure) throw failure;
    if (child.exitCode !== 0)
      throw Error(stderr || `Converter exited with code ${child.exitCode}`);
  } finally {
    clearTimeout(timeout);
    lines.close();
    if (child.exitCode === null && !child.killed) child.kill();
  }
}
