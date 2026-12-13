// @vitest-environment node
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { autoFillSchema } from "@sticker-smith/shared";
import { createTestLibrary, mediaTest } from "./testLibrary";
import { ConverterService } from "../src/main/services/converter/service";
import { autoFill } from "../src/main/services/autoFill";
import * as astra from "../src/main/services/astra";

afterEach(() => vi.unstubAllEnvs());

const selection = {
  packId: "pack",
  revision: "now",
  stickerIds: ["1", "2"],
  limit: 1,
  jobId: randomUUID(),
} as const;
it("requires explicit sharing and rejects local data and alternate commands in an Astra job", () => {
  const job = { ...selection, source: "astra", sharePreviews: true };
  expect(autoFillSchema.parse(job)).toEqual(job);
  for (const override of [
    { sharePreviews: false },
    { sharePreviews: undefined },
    { source: "local" },
    { examples: [] },
    { history: {} },
    { path: "/tmp/input" },
    { command: "something" },
    { limit: 4 },
    { stickerIds: ["1", "1"] },
    { stickerIds: [] },
  ])
    expect(autoFillSchema.safeParse({ ...job, ...override }).success).toBe(
      false,
    );
});

it("maps results by the exact preview keys, rejecting missing, extra or malformed entries", () => {
  const parse = (value: unknown) =>
    astra.parseAstra(JSON.stringify(value), ["image1", "image2"]);
  expect(parse({ image2: [], image1: ["💦"] })).toEqual([["💦"], []]);
  for (const entry of [
    { image1: [] },
    { image1: [], image2: [], image3: [] },
    { image1: ["😎", "😄", "🙂", "😝"], image2: [] },
    { image1: ["bad"], image2: [] },
  ]) {
    expect(() => parse(entry)).toThrow();
  }
});

it.skipIf(process.platform === "win32")(
  "runs the configured executable with anonymous inputs and deletes the temporary directory",
  async () => {
    const { root } = await createTestLibrary();
    const executable = path.join(root, "fixture codex");
    const log = path.join(root, "run.json");
    await fs.writeFile(
      executable,
      `#!${process.execPath}
    const fs=require("node:fs")
    fs.writeFileSync(${JSON.stringify(log)},JSON.stringify({dir:process.cwd(), files:fs.readdirSync("."),args:process.argv.slice(2),image:fs.readFileSync("image1.png","utf8")}))
    fs.writeFileSync("result.json",JSON.stringify({image1:["👍"]}))
  `,
      { mode: 0o700 },
    );
    vi.stubEnv("STICKER_SMITH_CODEX", executable);
    const png = Buffer.from("fixture").toString("base64");
    expect(await astra.askAstra([png], new AbortController().signal)).toEqual([
      ["👍"],
    ]);
    const run = JSON.parse(await fs.readFile(log, "utf8"));
    expect(run.files.sort()).toEqual(["image1.png", "schema.json"]);
    expect(run.image).toBe("fixture");
    expect(run.args).toEqual(
      expect.arrayContaining([
        "exec",
        "--ignore-user-config",
        "--ephemeral",
        "read-only",
        "gpt-6.3-astra",
        "--image",
        "image1.png",
      ]),
    );
    await expect(fs.stat(run.dir)).rejects.toThrow(/ENOENT/);
    vi.stubEnv("STICKER_SMITH_CODEX", path.join(root, "missing"));
    await expect(
      astra.askAstra([png], new AbortController().signal),
    ).rejects.toThrow(/CLI unavailable/);
  },
);

async function fixture() {
  const { library, generate } = await createTestLibrary();
  const { id: packId } = await library.createPack({ name: "Private name" });
  const file = generate("wave.webm", "-frames:v", "1", "-c:v", "libvpx-vp9");
  const { imported } = await library.importFiles(packId, Array(8).fill(file));
  const stickerIds = imported.map((s) => s.id);
  await new ConverterService(library).convert({ packId, stickerIds });
  const [privateId, ...ids] = stickerIds;
  await library.setStickerEmojis({
    packId,
    stickerId: privateId,
    emojis: ["💖"],
  });
  const before = await library.getPack(packId);
  const input = autoFillSchema.parse({
    packId,
    stickerIds: ids,
    jobId: randomUUID(),
    revision: before.pack.updatedAt,
    limit: 2,
    source: "astra",
    sharePreviews: true,
  });
  return { library, packId, input, privateId, before };
}

mediaTest(
  "only sends the selected previews, deduplicates choices and commits all batches together",
  async () => {
    const { library, packId, input, privateId, before } = await fixture();
    const ask = vi
      .spyOn(astra, "askAstra")
      .mockImplementation(async (images) => {
        expect((await library.getPack(packId)).pack.updatedAt).toEqual(
          before.pack.updatedAt,
        );
        for (const png of images)
          expect(Buffer.from(png, "base64").subarray(1, 4).toString()).toBe(
            "PNG",
          );
        return images.map(() => ["✌️", "✌", "👍"]);
      });
    const progress = vi.fn();
    const signal = new AbortController().signal;
    await expect(
      autoFill(
        library,
        { ...input, stickerIds: [privateId] },
        signal,
        progress,
      ),
    ).rejects.toThrow(/untagged/);
    expect(ask).not.toHaveBeenCalled();
    const result = await autoFill(library, input, signal, progress);
    expect(ask.mock.calls.map(([images]) => images.length)).toEqual([6, 1]);
    expect(progress.mock.calls).toEqual([[6], [7]]);
    expect(result.assignments).toEqual(
      input.stickerIds.map((stickerId) => ({
        stickerId,
        emojis: ["✌️", "👍"],
      })),
    );
    expect((await library.getPack(packId)).stickers[0].emojiList).toEqual([
      "💖",
    ]);
  },
);

mediaTest(
  "abandons the entire fill after cancellation, failed batches or an intervening manual edit",
  async () => {
    const { library, input, packId, before } = await fixture();
    const abort = new AbortController();
    const ask = vi
      .spyOn(astra, "askAstra")
      .mockImplementation(async (images) => images.map(() => ["😃"]));
    await expect(
      autoFill(library, input, abort.signal, () => abort.abort()),
    ).rejects.toThrow();
    expect(ask).toHaveBeenCalledTimes(1);
    const signal = new AbortController().signal;
    ask
      .mockResolvedValueOnce(Array(6).fill(["😄"]))
      .mockRejectedValueOnce(Error("offline"));
    await expect(autoFill(library, input, signal, vi.fn())).rejects.toThrow(
      /offline/,
    );
    expect(await library.getPack(packId)).toEqual(before);
    ask.mockImplementationOnce(async (images) => {
      await library.setStickerEmojis({
        packId,
        stickerId: input.stickerIds[0],
        emojis: ["🎉"],
      });
      return images.map(() => ["😄"]);
    });
    await expect(
      autoFill(
        library,
        { ...input, stickerIds: input.stickerIds.slice(0, 2) },
        signal,
        vi.fn(),
      ),
    ).rejects.toThrow(/changed/);
    expect(
      (await library.getPack(packId)).stickers.map((s) => s.emojiList),
    ).toEqual([["💖"], ["🎉"], [], [], [], [], [], []]);
  },
);

mediaTest(
  "local text works without weights and never tries Astra",
  async () => {
    const { library, input } = await fixture();
    vi.stubEnv("STICKER_SMITH_EMOJI_MODEL", "/missing/weights");
    const ask = vi
      .spyOn(astra, "askAstra")
      .mockRejectedValue(Error("Unexpected transmission"));
    const result = await autoFill(
      library,
      {
        ...input,
        source: "local",
        limit: 1,
        aliases: [{ word: "wave", emoji: "🥰" }],
        history: { enabled: false, examples: [] },
        examples: [],
      },
      new AbortController().signal,
      vi.fn(),
    );
    expect(result.source).toBe("Local text");
    expect(result.assignments).toEqual(
      input.stickerIds.map((stickerId) => ({ stickerId, emojis: ["🥰"] })),
    );
    expect(ask).not.toHaveBeenCalled();
  },
);
