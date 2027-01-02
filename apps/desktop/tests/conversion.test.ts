// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { createTestLibrary, tags, mediaTest } from "./testLibrary";
import type { ConversionJobEvent } from "@sticker-smith/shared";
import { ShellService } from "../src/main/services/shellService";
import * as backend from "../src/main/services/converter/backendProcess";
import { ConverterService } from "../src/main/services/converter/service";
import { resolveBackendCommand } from "../src/main/services/converter/backendResolver";
import {
  validateOutput,
  validatePackFiles,
} from "../src/main/services/converter/validate";
import { appendConversionEvent } from "../src/renderer/hooks/useConversionState";

it("keeps monotonic job totals beyond the history limit and ignores a late completion", () => {
  let history: ConversionJobEvent[] = [];
  const jobId = "a";
  history = appendConversionEvent(history, {
    jobId,
    type: "job_started",
    taskCount: 120,
  });
  for (let n = 1; n <= 120; n++) {
    history = appendConversionEvent(history, {
      jobId,
      type: "sticker_started",
    });
    history = appendConversionEvent(history, {
      jobId,
      type: n % 2 ? "sticker_completed" : "sticker_failed",
    });
    const event = history[0]!;
    expect(event.taskCount).toBe(120);
    expect(event.successCount! + event.failureCount!).toBe(n);
  }
  expect(history).toHaveLength(50);
  history = appendConversionEvent(history, {
    jobId: "b",
    type: "job_started",
    taskCount: 2,
  });
  expect(
    appendConversionEvent(history, { jobId, type: "job_finished" }),
  ).toEqual([{ jobId: "b", type: "job_started", taskCount: 2 }]);
});

it("stops starting file checks as soon as a sticker is unavailable", async () => {
  const { library, root } = await createTestLibrary();
  const pack = await library.createPack({ name: "Unavailable" });
  const source = path.join(root, "missing.webm");
  await fs.writeFile(source, "unconverted");
  const { imported } = await library.importFiles(pack.id, [source, source]);
  const next = imported[1]!;
  next.downloadState = "ready";
  const stat = vi.spyOn(fs, "stat");

  await expect(validatePackFiles({ pack, stickers: imported })).rejects.toThrow(
    "missing.webm needs repair. File is unavailable",
  );
  expect(stat).not.toHaveBeenCalledWith(next.absolutePath);
});

mediaTest(
  "converts PNG and MP4, preserves sources and edits, exports only validated members and skips re-encoding WebM",
  async () => {
    const { library, root, generate } = await createTestLibrary();
    const png = generate("image.png", "-frames:v", "1");
    const mp4 = generate("video.mp4", "-t", "0.25", "-c:v", "libx264");
    const pack = await library.createPack({ name: "검사" });
    const packId = pack.id;
    const converter = new ConverterService(library);
    const events: ConversionJobEvent[] = [];
    converter.setEventSink((event) => events.push(event));
    const run = vi.spyOn(backend, "runConversionBackendProcess");
    const { imported } = await library.importFiles(packId, [
      png,
      mp4,
      png,
      mp4,
    ]);
    const stickerIds = imported.map((item) => item.id);
    const initial = await library.getPack(packId);
    await expect(validatePackFiles(initial)).rejects.toThrow(/repair/);
    await Promise.all([
      converter.convert({ packId, stickerIds }),
      library.setStickerEmojis({
        packId,
        stickerId: stickerIds[0]!,
        emojis: tags,
      }),
    ]);
    expect(events.filter((e) => e.type === "sticker_failed")).toEqual([]);
    expect(run.mock.calls.length).toBeLessThanOrEqual(2);
    expect(
      run.mock.calls.flatMap(([input]) => input.request.tasks),
    ).toHaveLength(4);
    const details = await library.getPack(packId);
    expect(details.stickers[0]?.emojiList).toEqual(tags);
    await validatePackFiles(details);
    expect(await fs.readFile(imported[0]!.absolutePath)).toEqual(
      await fs.readFile(png),
    );
    expect(await fs.readFile(imported[1]!.absolutePath)).toEqual(
      await fs.readFile(mp4),
    );
    const src = details.stickers[0]!.absolutePath;
    await fs.writeFile(
      path.join(pack.rootPath, "webm", "orphan.webm"),
      "not media",
    );
    const target = await new ShellService(library).exportStickerFolder({
      packId,
      destinationRoot: root,
    });
    expect(await fs.readdir(target)).toHaveLength(4);
    const corrupt = path.join(root, "bad.webm");
    await fs.writeFile(corrupt, "bad");
    const extra = await library.importFiles(packId, [src, corrupt]);
    const after = await converter.convert({
      packId,
      stickerIds: extra.imported.map((item) => item.id),
    });
    expect(after.stickers[4]?.sha256).toBe(after.stickers[0]?.sha256);
    expect(after.stickers[5]?.downloadState).toBe("failed");
    expect(events.at(-1)).toMatchObject({
      type: "job_finished",
      successCount: 1,
      failureCount: 1,
    });
    await expect(validatePackFiles(after)).rejects.toThrow("bad.webm");
  },
  60000,
);

mediaTest(
  "keeps animated WebP moving and rejects a still result even after validation was cached",
  async () => {
    const { library, generate } = await createTestLibrary();
    const animation = generate(
      "moving.webp",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=128x96:rate=5",
      "-map",
      "1:v",
      "-t",
      "1",
      "-c:v",
      "libwebp_anim",
    );
    const still = generate("still.png", "-frames:v", "1");
    const { id: packId } = await library.createPack({ name: "Motion" });
    const { imported } = await library.importFiles(packId, [animation, still]);
    const { stickers } = await new ConverterService(library).convert({
      packId,
      stickerIds: imported.map((s) => s.id),
    });
    const command = await resolveBackendCommand();
    if (process.env.STICKER_SMITH_BACKEND_DIR) {
      for (const tool of [
        command.env.STICKER_SMITH_FFMPEG,
        command.env.STICKER_SMITH_FFPROBE,
      ])
        expect(path.dirname(tool!)).toBe(
          path.normalize(process.env.STICKER_SMITH_BACKEND_DIR),
        );
    }
    const motion = stickers[0]!.absolutePath;
    const image = stickers[1]!.absolutePath;
    await validateOutput(motion, "sticker", command);
    const frames = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-i",
      motion,
      "-vf",
      "scale=16:16",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "pipe:1",
    ]);
    expect(frames.length).toBeGreaterThan(256);
    expect(frames.subarray(0, 256)).not.toEqual(frames.subarray(-256));
    await validateOutput(image, "sticker", command, still);
    await expect(
      validateOutput(image, "sticker", command, animation),
    ).rejects.toThrow(/animation/);
  },
  60000,
);

mediaTest(
  "fits a wide cover inside transparent padding and preserves alpha through WebM re-encoding",
  async () => {
    const { library, generate } = await createTestLibrary();
    const src = generate("wide.png", "-frames:v", "1");
    const alpha = generate(
      "alpha.webm",
      "-vf",
      "scale=160:90,format=yuva420p,pad=320:180:80:44:color=black@0",
      "-t",
      "0.2",
      "-c:v",
      "libvpx-vp9",
    );
    const { id: packId } = await library.createPack({ name: "Alpha" });
    const { imported } = await library.importFiles(packId, [src, alpha]);
    const stickerIds = imported.map((s) => s.id);
    await library.setPackIcon({ packId, stickerId: stickerIds[0]! });
    const details = await new ConverterService(library).convert({
      packId,
      stickerIds,
    });
    await validatePackFiles(details);
    function mask(index: number) {
      return execFileSync("ffmpeg", [
        "-v",
        "error",
        "-c:v",
        "libvpx-vp9",
        "-i",
        details.stickers[index]!.absolutePath,
        "-vf",
        "alphaextract",
        "-frames:v",
        "1",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "gray",
        "pipe:1",
      ]);
    }
    const icon = mask(0);
    expect(icon.length).toBe(100 * 100);
    expect(icon.filter((value) => value > 127)).toHaveLength(100 * 56);
    expect(icon[0]).toBeLessThan(8);
    expect(icon[5050]).toBeGreaterThan(247);
    const sticker = mask(1);
    expect(sticker[0]).toBeLessThan(8);
    expect(sticker[144 * 512 + 256]).toBeGreaterThan(247);
  },
  60000,
);

it("reports unavailable manifest files without exposing filesystem errors", async () => {
  const { root, library } = await createTestLibrary();
  const pack = await library.createPack({ name: "Unavailable" });
  const file = path.join(root, "sample.webm");
  await fs.writeFile(file, "bad");
  await library.importFiles(pack.id, [file]);
  const details = await library.getReviewManifest(pack.id);
  const item = details.stickers[0]!;
  item.downloadState = "ready";
  item.sha256 = "recorded";
  item.sizeBytes = 3;
  const unavailable = () =>
    expect(validatePackFiles(details)).rejects.toThrow(
      /^sample\.webm needs repair\. File is unavailable$/,
    );

  await unavailable();
  await fs.mkdir(item.absolutePath);
  await unavailable();
  await fs.rmdir(item.absolutePath);
  await fs.copyFile(file, item.absolutePath);
  item.sizeBytes++;
  await unavailable();
  item.sizeBytes--;
  item.sha256 = null;
  await unavailable();
  item.sha256 = "recorded";
  delete item.sourceRelativePath;
  await unavailable();
});

mediaTest(
  "validates legacy exports with one stat and one read per file",
  async () => {
    const { root, library, generate } = await createTestLibrary();
    const { id: packId } = await library.createPack({ name: "Legacy" });
    const source = generate(
      "ready.webm",
      "-frames:v",
      "1",
      "-c:v",
      "libvpx-vp9",
    );
    const { imported } = await library.importFiles(packId, [source]);
    const details = await new ConverterService(library).convert({
      packId,
      stickerIds: [imported[0]!.id],
    });
    const item = details.stickers[0]!;
    delete item.sourceRelativePath;
    await library.saveReviewedProject(details);
    const stat = vi.spyOn(fs, "stat");
    const read = vi.spyOn(fs, "readFile");
    const open = vi.spyOn(fs, "open");
    await new ShellService(library).exportStickerFolder({
      packId,
      destinationRoot: root,
    });
    expect(open).not.toHaveBeenCalledWith(item.absolutePath, "r");
    expect(
      stat.mock.calls.filter(([file]) => file === item.absolutePath),
    ).toHaveLength(1);
    expect(
      read.mock.calls.filter(([file]) => file === item.absolutePath),
    ).toHaveLength(1);
    item.sha256 = "different";
    await expect(validatePackFiles(details)).rejects.toThrow(
      "File has changed since import",
    );
  },
);

mediaTest(
  "repairs mislabeled early-v4 files after backing up the only original",
  async () => {
    const { library, generate } = await createTestLibrary();
    const source = generate("a.png", "-frames:v", "1");
    const pack = await library.createPack({ name: "Old" });
    const packId = pack.id;
    const {
      imported: [item],
    } = await library.importFiles(packId, [source]);
    const output = path.join(pack.rootPath, "webm", item!.relativePath);
    await fs.rename(item!.absolutePath, output);
    const manifest = path.join(pack.rootPath, "pack.json");
    const record = JSON.parse(await fs.readFile(manifest, "utf8"));
    delete record.stickers[0].sourceRelativePath;
    record.stickers[0].downloadState = "ready";
    record.stickers[0].sizeBytes = (await fs.stat(output)).size;
    record.stickers[0].sha256 = "legacy";
    await fs.writeFile(manifest, JSON.stringify(record));
    const legacy = await library.getPack(packId);
    expect(legacy.stickers[0]?.downloadState).toBe("failed");
    await expect(validatePackFiles(legacy)).rejects.toThrow(/repair/);
    const repaired = await new ConverterService(library).convert({
      packId,
      stickerIds: [item!.id],
    });
    await validatePackFiles(repaired);
    expect(
      await fs.readFile(
        path.join(
          pack.rootPath,
          "source",
          repaired.stickers[0]!.sourceRelativePath!,
        ),
      ),
    ).toEqual(await fs.readFile(source));
  },
  60000,
);

mediaTest(
  "fails closed for audio, excessive duration, incorrect dimensions, and oversized files",
  async () => {
    const { library, root, generate } = await createTestLibrary();
    const pack = await library.createPack({ name: "Invalid" });
    const invalid = [
      generate(
        "audio.webm",
        "-f",
        "lavfi",
        "-i",
        "anullsrc",
        "-t",
        "0.2",
        "-c:v",
        "libvpx-vp9",
        "-c:a",
        "libopus",
      ),
      generate("long.webm", "-t", "3.2", "-c:v", "libvpx-vp9"),
      generate(
        "small.webm",
        "-t",
        "0.2",
        "-vf",
        "scale=128:72",
        "-c:v",
        "libvpx-vp9",
      ),
      path.join(root, "large.webm"),
    ];
    await fs.writeFile(invalid[3]!, Buffer.alloc(256 * 1024 + 1));
    const command = await resolveBackendCommand();
    for (const file of invalid)
      await expect(validateOutput(file, "sticker", command)).rejects.toThrow();
    expect((await library.getPack(pack.id)).stickers).toHaveLength(0);
  },
  60000,
);

it("finishes every pending task when a worker exits and starts the next queued job", async () => {
  const { library, root } = await createTestLibrary();
  const { id: packId } = await library.createPack({ name: "Interrupted" });
  const source = path.join(root, "sample.png");
  await fs.writeFile(source, "test");
  const { imported } = await library.importFiles(packId, [
    source,
    source,
    source,
  ]);
  const stickerIds = imported.map((item) => item.id);
  const converter = new ConverterService(library);
  const events: ConversionJobEvent[] = [];
  converter.setEventSink((event) => events.push(event));
  vi.spyOn(backend, "runConversionBackendProcess").mockRejectedValue(
    Error("Worker exited"),
  );
  await Promise.all([
    converter.convert({ packId, stickerIds }),
    converter.convert({ packId, stickerIds: stickerIds.slice(0, 1) }),
  ]);
  expect(events.filter((e) => e.type === "sticker_failed")).toHaveLength(4);
  const completed = events.filter((e) => e.type === "job_finished");
  expect(completed.map((e) => e.failureCount)).toEqual([3, 1]);
  expect(completed[0]?.jobId).not.toEqual(completed[1]?.jobId);
  expect(
    (await library.getPack(packId)).stickers.every(
      (s) => s.downloadState === "failed",
    ),
  ).toBe(true);
  expect(
    (await fs.readdir((await library.getPack(packId)).pack.rootPath)).some(
      (file) => file.startsWith(".convert-"),
    ),
  ).toBe(false);
});

it("reads the final converter message without a newline and rejects mismatched output or a missing process", async () => {
  const { root } = await createTestLibrary();
  const task = {
    stickerId: "one",
    mode: "sticker" as const,
    sourcePath: path.join(root, "image.png"),
    outputPath: path.join(root, "one.webm"),
  };
  const request = { jobId: "job", outputRoot: root, tasks: [task] };
  const start = {
    type: "sticker_started",
    jobId: "job",
    stickerId: "one",
    mode: "sticker",
  };
  const done = {
    ...start,
    type: "sticker_completed",
    sizeBytes: 42,
    outputPath: task.outputPath,
  };
  const onEvent = vi.fn(async () => {});
  const run = (messages: unknown[], command = process.execPath) =>
    backend.runConversionBackendProcess({
      backend: {
        command,
        args: [
          "-e",
          "process.stdin.resume();process.stdout.write(process.argv[1])",
          messages.map((msg) => JSON.stringify(msg)).join("\r\n"),
        ],
        cwd: root,
        env: process.env,
      },
      request,
      onEvent,
    });
  await run([start, done]);
  expect(onEvent.mock.calls).toEqual([
    [task, start],
    [task, done],
  ]);
  onEvent.mockClear();
  await expect(
    run([{ ...done, outputPath: path.join(root, "wrong.webm") }]),
  ).rejects.toThrow(/Unexpected conversion output/);
  await expect(run([], path.join(root, "missing"))).rejects.toThrow();
  expect(onEvent).not.toHaveBeenCalled();
});

mediaTest(
  "shows completed stickers and errors while the rest of a small job is still running",
  async () => {
    const { library, generate } = await createTestLibrary();
    const { id: packId } = await library.createPack({ name: "Progress" });
    const png = generate("still.png", "-frames:v", "1");
    const webm = generate("ready.webm", "-frames:v", "1", "-c:v", "libvpx-vp9");
    const { imported } = await library.importFiles(packId, [webm, png, png]);
    const events: ConversionJobEvent[] = [];
    const converter = new ConverterService(library);
    converter.setEventSink((event) => events.push(event));
    let intermediate: string[] = [];
    vi.spyOn(backend, "runConversionBackendProcess").mockImplementation(
      async ({ request, onEvent }) => {
        const [bad, good] = request.tasks;
        await onEvent(bad!, {
          type: "sticker_failed",
          jobId: request.jobId,
          stickerId: bad!.stickerId,
          mode: bad!.mode,
          error: "bad input",
        });
        await vi.waitFor(
          () =>
            expect(
              events.some((event) => event.type === "sticker_failed"),
            ).toBe(true),
          { timeout: 3000 },
        );
        intermediate = events.map((event) => event.type);
        await fs.copyFile(webm, good!.outputPath);
        await onEvent(good!, {
          type: "sticker_completed",
          jobId: request.jobId,
          stickerId: good!.stickerId,
          mode: good!.mode,
          outputPath: good!.outputPath,
          sizeBytes: (await fs.stat(webm)).size,
        });
        throw Error("Worker exited with code 1");
      },
    );
    await converter.convert({
      packId,
      stickerIds: imported.map((item) => item.id),
    });
    expect(intermediate).toContain("sticker_completed");
    expect(intermediate).toContain("sticker_failed");
    expect(events.at(-1)).toMatchObject({
      type: "job_finished",
      successCount: 2,
      failureCount: 1,
    });
  },
);

mediaTest(
  "reuses only the bytes that passed decoding when a source changes",
  async () => {
    const { library, generate } = await createTestLibrary();
    const original = generate(
      "original.webm",
      "-frames:v",
      "1",
      "-c:v",
      "libvpx-vp9",
    );
    const { id: packId } = await library.createPack({ name: "Reuse" });
    const {
      imported: [item],
    } = await library.importFiles(packId, [original]);
    const converter = new ConverterService(library);
    converter.setEventSink((event) => {
      if (event.type === "sticker_started")
        writeFileSync(item!.absolutePath, "changed");
    });
    const details = await converter.convert({ packId, stickerIds: [item!.id] });
    await validatePackFiles(details);
    expect(await fs.readFile(details.stickers[0]!.absolutePath)).toEqual(
      await fs.readFile(original),
    );
  },
);

mediaTest(
  "trims from the original, resets, and exports ordered copies offline",
  async () => {
    const { root, library, generate } = await createTestLibrary();
    const { id: packId } = await library.createPack({ name: "Loop" });
    const source = generate("original.webm", "-t", "1", "-c:v", "libvpx-vp9");
    const { imported } = await library.importFiles(packId, [source]);
    const stickerIds = imported.map((s) => s.id);
    const converter = new ConverterService(library);
    await converter.convert({ packId, stickerIds });
    const trim = { start: 0.25, end: 0.75 };
    const result = await converter.convert({ packId, stickerIds, trim });
    expect(result.stickers[0]?.trim).toEqual(trim);
    const duration = execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      result.stickers[0]!.absolutePath,
    ]);
    expect(Number(duration)).toBeCloseTo(0.5, 1);
    const profile = { numbered: true, folder: "Proofs" };
    const out = await new ShellService(library).exportStickerFolder({
      packId,
      profile,
      destinationRoot: root,
    });
    expect(await fs.readdir(out)).toEqual(["sticker-001.webm"]);
    const reset = await converter.convert({ packId, stickerIds, trim: null });
    expect(reset.stickers[0]?.trim).toBeUndefined();
    expect(reset.pack.exportProfile).toEqual(profile);
    expect(await fs.readFile(reset.stickers[0]!.absolutePath)).toEqual(
      await fs.readFile(source),
    );
  },
  30000,
);

mediaTest("creates the export root once and keeps nested paths", async () => {
  const { root, library, generate } = await createTestLibrary();
  const { id: packId } = await library.createPack({ name: "Export" });
  const file = generate("sample.webm", "-frames:v", "1", "-c:v", "libvpx-vp9");
  const { imported } = await library.importFiles(packId, [file, file]);
  const stickerIds = imported.map((item) => item.id);
  await new ConverterService(library).convert({ packId, stickerIds });
  const nested = "subfolder/sample.webm";
  await library.renameSticker({
    packId,
    stickerId: stickerIds[0]!,
    nextRelativePath: nested,
  });

  const mkdir = vi.spyOn(fs, "mkdir");
  const target = await new ShellService(library).exportStickerFolder({
    packId,
    destinationRoot: root,
  });
  expect(mkdir.mock.calls.filter(([dir]) => dir === target)).toHaveLength(1);
  const original = await fs.readFile(file);
  for (const name of [nested, imported[1]!.relativePath])
    expect(await fs.readFile(path.join(target, name))).toEqual(original);
});
