import { encodeTrim } from "./trim";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  ConversionJobEvent,
  ConversionTask,
  ConvertInput,
} from "@sticker-smith/shared";
import type { LibraryService } from "../library/service";
import { runConversionBackendProcess } from "./backendProcess";
import { resolveBackendCommand } from "./backendResolver";
import { buildConversionTasks } from "./conversionTasks";
import { validateOutputWithHash } from "./validate";
import type { BackendCommand } from "./types";

async function tryReuse(task: ConversionTask, backend: BackendCommand) {
  if (task.trim || !/\.webm$/i.test(task.sourcePath)) return null;
  return validateOutputWithHash(task.sourcePath, task.mode, backend).catch(
    () => null,
  );
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
) {
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (nextIndex < items.length) {
        await worker(items[nextIndex++]!);
      }
    }),
  );
}

export class ConverterService {
  private eventSink?: (event: ConversionJobEvent) => void;
  private queue = Promise.resolve();

  constructor(private readonly libraryService: LibraryService) {}

  setEventSink(eventSink: (event: ConversionJobEvent) => void) {
    this.eventSink = eventSink;
  }

  convert(input: ConvertInput, { returnSelectedOnly = false } = {}) {
    const job = this.queue.then(() => this.runJob(input, returnSelectedOnly));
    this.queue = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }

  private async runJob(
    { packId, stickerIds, trim }: ConvertInput,
    returnSelectedOnly: boolean,
  ) {
    if (trim !== undefined && stickerIds.length !== 1)
      throw Error("Trim one sticker at a time.");
    const context = await this.libraryService.getConversionContext(
      packId,
      stickerIds,
      { returnSelectedOnly },
    );
    if ("stickers" in context) return context;
    const { pack, selected } = context;
    const tasks = buildConversionTasks(pack, selected);
    if (trim !== undefined) tasks[0]!.trim = trim ?? undefined;

    const { name: packName, rootPath } = pack;
    const jobId = randomUUID();
    const files = new Map(
      selected.map((s) => [s.id, s.originalFileName ?? s.relativePath]),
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

    type ValidatedCommit = {
      task: ConversionTask;
      sizeBytes: number;
      sha256?: string;
    };
    const commitBuffer: ValidatedCommit[] = [];
    const failureBuffer: Array<{ task: ConversionTask; error: unknown }> = [];
    let flushChain = Promise.resolve();

    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    const flushCommits = () => {
      clearTimeout(flushTimer);
      flushTimer = undefined;
      flushChain = flushChain.then(async () => {
        if (commitBuffer.length) {
          const batch = commitBuffer.splice(0, commitBuffer.length);
          try {
            const paths = await this.libraryService.recordConversionResults(
              packId,
              batch.map(({ task, sizeBytes, sha256 }) => ({
                stickerId: task.stickerId,
                mode: task.mode,
                trim: task.trim,
                stagedPath: task.outputPath,
                sizeBytes,
                sha256,
              })),
            );
            for (const { task, sizeBytes } of batch) {
              if (!pending.delete(task)) continue;
              successCount++;
              emit({
                type: "sticker_completed",
                stickerId: task.stickerId,
                mode: task.mode,
                outputPath: paths.get(task.stickerId),
                sizeBytes,
              });
            }
          } catch {
            // Isolate individual failures so one bad entry cannot block others.
            for (const { task, sizeBytes, sha256 } of batch) {
              if (!pending.has(task)) continue;
              try {
                const outputPath =
                  await this.libraryService.recordConversionResult(packId, {
                    stickerId: task.stickerId,
                    mode: task.mode,
                    trim: task.trim,
                    stagedPath: task.outputPath,
                    sizeBytes,
                    sha256,
                  });
                pending.delete(task);
                successCount++;
                emit({
                  type: "sticker_completed",
                  stickerId: task.stickerId,
                  mode: task.mode,
                  outputPath,
                  sizeBytes,
                });
              } catch (error) {
                failureBuffer.push({ task, error });
              }
            }
          }
        }
        if (failureBuffer.length) {
          const failedBatch = failureBuffer
            .splice(0, failureBuffer.length)
            .filter(({ task }) => pending.delete(task));
          if (failedBatch.length) {
            await this.libraryService
              .recordConversionFailures(
                packId,
                failedBatch.map(({ task }) => task.stickerId),
              )
              .catch(console.error);
            for (const { task, error } of failedBatch) {
              emit({
                type: "sticker_failed",
                stickerId: task.stickerId,
                mode: task.mode,
                error: error instanceof Error ? error.message : String(error),
              });
            }
          }
        }
      });
      return flushChain;
    };

    const scheduleFlush = () => {
      if (commitBuffer.length + failureBuffer.length >= 24) void flushCommits();
      else flushTimer ??= setTimeout(flushCommits, 250);
    };

    const fail = (task: ConversionTask, error: unknown) => {
      if (!pending.has(task)) return;
      failureBuffer.push({ task, error });
      scheduleFlush();
    };

    emit({ type: "job_started", taskCount: tasks.length });
    try {
      const backend = await resolveBackendCommand();
      stage = await fs.mkdtemp(path.join(rootPath, ".convert-"));
      const outputRoot = await fs.realpath(stage);
      for (const task of tasks)
        task.outputPath = path.join(outputRoot, `${randomUUID()}.webm`);

      const start = ({ stickerId, mode }: ConversionTask) =>
        emit({ type: "sticker_started", stickerId, mode });

      const validationPromises: Promise<void>[] = [];
      const queueValidated = (
        task: ConversionTask,
        validated?: { sizeBytes: number; sha256?: string },
      ) => {
        if (!pending.has(task)) return;
        const p = (async () => {
          try {
            const { sizeBytes, sha256 } =
              validated ??
              (await validateOutputWithHash(
                task.outputPath,
                task.mode,
                backend,
                task.sourcePath,
              ));
            commitBuffer.push({ task, sizeBytes, sha256 });
            scheduleFlush();
          } catch (error) {
            fail(task, error);
          }
        })();
        validationPromises.push(p);
      };

      // Check reusable WebMs in parallel; encode remaining tasks in one multi-core worker process.
      const encode: ConversionTask[] = [];
      await runWithConcurrency(tasks, 16, async (task) => {
        if (task.trim) {
          start(task);
          try {
            await encodeTrim(task, backend);
            queueValidated(task);
          } catch (error) {
            fail(task, error);
          }
          return;
        }
        const validated = await tryReuse(task, backend);
        if (!validated) {
          encode.push(task);
          return;
        }
        start(task);
        try {
          // Stage exactly the bytes that passed validation. The source may
          // change while the decoder or other workers are running.
          await fs.writeFile(task.outputPath, validated.buffer);
          queueValidated(task, validated);
        } catch (error) {
          fail(task, error);
        }
      });

      if (encode.length) {
        const unfinished = new Set(encode);
        try {
          await runConversionBackendProcess({
            backend,
            request: { jobId, outputRoot, tasks: encode },
            async onEvent(task, event) {
              if (event.type !== "sticker_started") unfinished.delete(task);
              switch (event.type) {
                case "sticker_started":
                  start(task);
                  return;
                case "sticker_failed":
                  fail(task, event.error);
                  return;
                case "sticker_completed":
                  queueValidated(task);
                  return;
              }
            },
          });
        } catch (error) {
          for (const task of unfinished) fail(task, error);
        }
      }

      await Promise.all(validationPromises);
      await flushCommits();
      for (const task of pending) {
        fail(task, "Conversion stopped before finishing");
      }
      await flushCommits();
    } catch (error) {
      for (const task of pending) fail(task, error);
      await flushCommits();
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
    return this.libraryService.getPack(
      packId,
      returnSelectedOnly ? new Set(stickerIds) : undefined,
    );
  }
}
