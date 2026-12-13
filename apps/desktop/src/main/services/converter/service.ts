import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import type {
  ConversionJobEvent,
  ConversionTask,
  ConversionJobRequest,
} from "@sticker-smith/shared";
import type { LibraryService } from "../library/service";
import { runConversionBackendProcess } from "./backendProcess";
import { resolveBackendCommand } from "./backendResolver";
import { buildConversionTasks } from "./conversionTasks";
import { validateOutput } from "./validate";
import type { BackendCommand } from "./types";

async function canReuse(task: ConversionTask, backend: BackendCommand) {
  if (!/\.webm$/i.test(task.sourcePath)) return false;
  return validateOutput(task.sourcePath, task.mode, backend).catch(() => false);
}

// Reuse conforming files and share one Python process for the remaining batch.
async function runBatch(
  backend: BackendCommand,
  request: ConversionJobRequest,
  {
    start,
    complete,
    fail,
  }: {
    start: (task: ConversionTask) => void;
    complete: (task: ConversionTask) => Promise<void>;
    fail: (task: ConversionTask, error: unknown) => Promise<void>;
  },
) {
  const encode: ConversionTask[] = [];
  for (const task of request.tasks) {
    if (!(await canReuse(task, backend))) {
      encode.push(task);
      continue;
    }
    start(task);
    try {
      await fs.copyFile(task.sourcePath, task.outputPath);
      await complete(task);
    } catch (error) {
      await fail(task, error);
    }
  }
  if (!encode.length) return;
  try {
    await runConversionBackendProcess({
      backend,
      request: { ...request, tasks: encode },
      async onEvent(task, event) {
        switch (event.type) {
          case "sticker_started":
            return start(task);
          case "sticker_failed":
            return fail(task, event.error);
          case "sticker_completed":
            return complete(task);
        }
      },
    });
  } catch (error) {
    for (const task of encode) await fail(task, error);
  }
}

export class ConverterService {
  private eventSink?: (event: ConversionJobEvent) => void;
  private queue = Promise.resolve();

  constructor(private readonly libraryService: LibraryService) {}

  setEventSink(eventSink: (event: ConversionJobEvent) => void) {
    this.eventSink = eventSink;
  }

  convert(input: { packId: string; stickerIds: string[] }) {
    const job = this.queue.then(() =>
      this.runJob(input.packId, input.stickerIds),
    );
    this.queue = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }

  private async runJob(packId: string, stickerIds: string[]) {
    const details = await this.libraryService.getConversionContext(
      packId,
      stickerIds,
    );
    const tasks = buildConversionTasks(details, stickerIds);
    if (!tasks.length) return details;

    const { name: packName, rootPath } = details.pack;
    const jobId = randomUUID();
    const files = new Map(
      details.stickers.map((s) => [s.id, s.originalFileName ?? s.relativePath]),
    );
    const emit = (event: Omit<ConversionJobEvent, "jobId">) =>
      this.eventSink?.({
        ...event,
        jobId,
        packId,
        packName,
        fileName: event.stickerId && files.get(event.stickerId),
      });
    const pending = new Set(tasks);
    let successCount = 0;
    let stage: string | undefined;

    const fail = async (task: ConversionTask, error: unknown) => {
      if (!pending.delete(task)) return;
      const { stickerId, mode } = task;
      await this.libraryService
        .recordConversionFailure(packId, stickerId)
        .catch(console.error);
      emit({
        type: "sticker_failed",
        stickerId,
        mode,
        error: error instanceof Error ? error.message : String(error),
      });
    };

    emit({ type: "job_started", taskCount: tasks.length });
    try {
      const backend = await resolveBackendCommand();
      stage = await fs.mkdtemp(path.join(rootPath, ".convert-"));
      const outputRoot = await fs.realpath(stage);
      for (const task of tasks)
        task.outputPath = path.join(outputRoot, `${randomUUID()}.webm`);

      const complete = async (task: ConversionTask) => {
        if (!pending.has(task)) return;
        const { stickerId, mode, outputPath: stagedPath } = task;
        try {
          const sizeBytes = await validateOutput(stagedPath, mode, backend);
          const outputPath = await this.libraryService.recordConversionResult(
            packId,
            { stickerId, mode, stagedPath, sizeBytes },
          );
          pending.delete(task);
          successCount++;
          emit({
            type: "sticker_completed",
            stickerId,
            mode,
            outputPath,
            sizeBytes,
          });
        } catch (error) {
          await fail(task, error);
        }
      };

      const workers = availableParallelism() >= 4 ? 2 : 1;
      await Promise.all(
        Array.from({ length: workers }, (_, i) =>
          runBatch(
            backend,
            {
              jobId,
              outputRoot,
              tasks: tasks.filter((_, index) => index % workers === i),
            },
            {
              start: ({ stickerId, mode }) =>
                emit({ type: "sticker_started", stickerId, mode }),
              complete,
              fail,
            },
          ),
        ),
      );
      for (const task of pending)
        await fail(task, "Conversion stopped before finishing");
    } catch (error) {
      for (const task of pending) await fail(task, error);
    } finally {
      emit({
        type: "job_finished",
        successCount,
        failureCount: tasks.length - successCount,
      });
      if (stage)
        await fs
          .rm(stage, { force: true, recursive: true })
          .catch(console.error);
    }
    return this.libraryService.getPack(packId);
  }
}
