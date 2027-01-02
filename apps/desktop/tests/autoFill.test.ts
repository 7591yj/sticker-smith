// @vitest-environment node
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { autoFillSchema } from "@sticker-smith/shared";
import { createTestLibrary, mediaTest } from "./testLibrary";
import { ConverterService } from "../src/main/services/converter/service";
import { autoFill, suggestEmoji } from "../src/main/services/autoFill";
import { preparePreviewBatch } from "../src/main/services/emojiPreviews";
import * as agents from "../src/main/services/emojiAgents";

afterEach(() => vi.unstubAllEnvs());

const selection = {
  packId: "pack",
  revision: "now",
  stickerIds: ["1", "2"],
  limit: 1,
  jobId: randomUUID(),
} as const;
it.each(["codex", "claude"])(
  "requires explicit sharing and rejects local data and alternate commands for %s",
  (source) => {
    const job = { ...selection, source, sharePreviews: true };
    expect(autoFillSchema.parse(job)).toEqual(job);
    for (const override of [
      { sharePreviews: false },
      { sharePreviews: undefined },
      { source: "local" },
      { examples: [] },
      { history: {} },
      { path: "/tmp/input" },
      { command: "something" },
      { source: "unknown" },
      { model: "--help" },
      { model: "sonnet --tools Bash" },
      { model: "x".repeat(129) },
      { limit: 4 },
      { stickerIds: ["1", "1"] },
      { stickerIds: [] },
    ])
      expect(autoFillSchema.safeParse({ ...job, ...override }).success).toBe(
        false,
      );
  },
);

it("maps results by the exact preview keys, rejecting missing, extra or malformed entries", () => {
  const parse = (value: unknown) =>
    agents.parseChoices(value, ["image1", "image2"]);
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
    expect(
      await agents.askAgent(
        [png],
        new AbortController().signal,
        "codex",
        "gpt-6.3-astra",
      ),
    ).toEqual([["👍"]]);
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
      agents.askAgent(
        [png],
        new AbortController().signal,
        "codex",
        "gpt-6.3-astra",
      ),
    ).rejects.toThrow(/CLI unavailable/);
  },
);

it.skipIf(process.platform === "win32")(
  "sends only inline previews to Claude Code and accepts only a successful structured result",
  async () => {
    const { root } = await createTestLibrary();
    const executable = path.join(root, "fixture claude");
    const log = path.join(root, "run.json");
    const reply = path.join(root, "reply");
    await fs.writeFile(
      executable,
      `#!${process.execPath}
    const fs=require("node:fs")
    const input=JSON.parse(fs.readFileSync(0,"utf8"))
    fs.writeFileSync(${JSON.stringify(log)},JSON.stringify({dir:process.cwd(),files:fs.readdirSync("."),args:process.argv.slice(2),input}))
    console.log(JSON.stringify({type:"assistant",text:"ignore me"}))
    console.log(fs.readFileSync(${JSON.stringify(reply)},"utf8"))
  `,
      { mode: 0o700 },
    );
    vi.stubEnv("STICKER_SMITH_CLAUDE", executable);
    vi.stubEnv("STICKER_SMITH_CODEX", path.join(root, "missing"));
    const pngs = ["first", "second"].map((value) =>
      Buffer.from(value).toString("base64"),
    );
    const result = {
      type: "result",
      subtype: "success",
      is_error: false,
      structured_output: { image2: ["😡"], image1: ["😂"] },
    };
    await fs.writeFile(reply, JSON.stringify(result));
    const ask = (model?: string) =>
      agents.askAgent(pngs, new AbortController().signal, "claude", model);
    expect(await ask()).toEqual([["😂"], ["😡"]]);
    const run = JSON.parse(await fs.readFile(log, "utf8"));
    expect(run.files).toEqual([]);
    expect(run.args).not.toContain("--model");
    expect(run.args).toEqual(
      expect.arrayContaining([
        "--no-session-persistence",
        "--restricted",
        "--safe-mode",
        "--strict-mcp-config",
        "--json-schema",
      ]),
    );
    expect(run.args[run.args.indexOf("--tools") + 1]).toBe("");
    expect(run.input.message.content).toEqual([
      ...pngs.map((data) => ({
        type: "image",
        source: { type: "base64", media_type: "image/png", data },
      })),
      { type: "text", text: expect.any(String) },
    ]);
    await expect(fs.stat(run.dir)).rejects.toThrow(/ENOENT/);
    for (const override of [
      { is_error: true },
      { subtype: "error_max_turns" },
      {
        structured_output: undefined,
        result: JSON.stringify(result.structured_output),
      },
      { structured_output: { image1: ["oops"] } },
    ]) {
      await fs.writeFile(reply, JSON.stringify({ ...result, ...override }));
      await expect(ask("sonnet")).rejects.toThrow(
        /Claude Code could not return valid emoji/,
      );
    }
    const failed = JSON.parse(await fs.readFile(log, "utf8"));
    expect(failed.args[failed.args.indexOf("--model") + 1]).toBe("sonnet");
    await expect(fs.stat(failed.dir)).rejects.toThrow(/ENOENT/);
    vi.stubEnv("STICKER_SMITH_CLAUDE", path.join(root, "missing"));
    await expect(ask()).rejects.toThrow(/Claude Code CLI unavailable/);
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
    source: "claude",
    model: "sonnet",
    sharePreviews: true,
  });
  return { library, packId, input, privateId, before };
}

mediaTest(
  "rechecks the batch on decode failure and drops tags added during preparation",
  async () => {
    const { library, packId, before } = await fixture();
    const targets = before.stickers.slice(1, 4);
    const [damaged, tagged, unchanged] = targets;
    const read = library.getPreviewStickers.bind(library);
    const checks = vi
      .spyOn(library, "getPreviewStickers")
      .mockImplementationOnce(async (id, ids) => {
        const snapshot = await read(id, ids);
        await fs.truncate(damaged.absolutePath);
        await library.setStickerEmojis({
          packId,
          stickerId: tagged.id,
          emojis: ["🎉"],
        });
        return snapshot;
      });
    const signal = new AbortController().signal;
    const batch = await preparePreviewBatch(
      library,
      before,
      targets,
      signal,
      false,
    );
    expect(batch.map((item) => item.id)).toEqual([unchanged.id]);
    expect(checks).toHaveBeenCalledTimes(3);
    await expect(
      preparePreviewBatch(library, before, targets, signal, true),
    ).rejects.toThrow(/draft changed/);
  },
  30000,
);

mediaTest(
  "returns ranked CLI choices for import review without writing to the draft",
  async () => {
    const { library, packId, input, before } = await fixture();
    const stat = vi.spyOn(fs, "stat");
    const stickerIds = [...input.stickerIds].reverse();
    const ask = vi
      .spyOn(agents, "askAgent")
      .mockImplementation(async (images) => images.map(() => ["😅", "🥳"]));
    const result = await suggestEmoji(
      library,
      { ...input, stickerIds },
      new AbortController().signal,
      vi.fn(),
    );
    expect(stat).not.toHaveBeenCalledWith(before.stickers[0]!.absolutePath);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(result.assignments).toEqual(
      stickerIds.map((stickerId) => ({
        stickerId,
        emojis: ["😅", "🥳"],
      })),
    );
    expect(await library.getPack(packId)).toEqual(before);
  },
);

mediaTest(
  "keeps untouched CLI predictions when the gallery changes between batches",
  async () => {
    const { library, packId, input } = await fixture();
    const ask = vi
      .spyOn(agents, "askAgent")
      .mockImplementation(async (images) => {
        if (images.length === 6) {
          await library.renamePack({ packId, name: "Renamed" });
          await library.setStickerEmojis({
            packId,
            stickerId: input.stickerIds[0],
            emojis: ["🎉"],
          });
        }
        return images.map(() => ["😄"]);
      });
    const result = await suggestEmoji(
      library,
      input,
      new AbortController().signal,
      vi.fn(),
    );
    expect(ask.mock.calls.map(([images]) => images.length)).toEqual([6, 1]);
    expect(result.assignments.map((a) => a.stickerId)).toEqual(
      input.stickerIds,
    );
    expect((await library.getPack(packId)).stickers[1].emojiList).toEqual([
      "🎉",
    ]);
  },
);

mediaTest(
  "only sends the selected previews, deduplicates choices and commits all batches together",
  async () => {
    const { library, packId, input, privateId, before } = await fixture();
    const ask = vi
      .spyOn(agents, "askAgent")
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
    expect(ask.mock.calls.map(([, , agent, model]) => [agent, model])).toEqual([
      ["claude", "sonnet"],
      ["claude", "sonnet"],
    ]);
    expect(result.source).toBe("Claude Code");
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
      .spyOn(agents, "askAgent")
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
    ).rejects.toThrow(/draft changed/);
    expect(
      (await library.getPack(packId)).stickers.map((s) => s.emojiList),
    ).toEqual([["💖"], ["🎉"], [], [], [], [], [], []]);
  },
);

mediaTest(
  "cancels a fill after suggestions finish but before the locked edit",
  async () => {
    const { library, input, packId, before } = await fixture();
    const abort = new AbortController();
    vi.spyOn(agents, "askAgent").mockResolvedValue([["😄"]]);
    const fill = library.fillEmptyEmojis.bind(library);
    vi.spyOn(library, "fillEmptyEmojis").mockImplementation(
      (request, guard) => {
        abort.abort(Error("Cancelled"));
        return fill(request, guard);
      },
    );
    await expect(
      autoFill(
        library,
        { ...input, stickerIds: input.stickerIds.slice(0, 1) },
        abort.signal,
        vi.fn(),
      ),
    ).rejects.toThrow("Cancelled");
    expect(await library.getPack(packId)).toEqual(before);
  },
);

mediaTest(
  "rejects a stale draft even when the agent suggests no emojis",
  async () => {
    const { library, input, packId } = await fixture();
    const fill = vi.spyOn(library, "fillEmptyEmojis");
    vi.spyOn(agents, "askAgent").mockImplementation(async () => {
      await library.renamePack({ packId, name: "Renamed" });
      return [[]];
    });
    await expect(
      autoFill(
        library,
        { ...input, stickerIds: input.stickerIds.slice(0, 1) },
        new AbortController().signal,
        vi.fn(),
      ),
    ).rejects.toThrow(/draft changed/);
    expect(fill).not.toHaveBeenCalled();
  },
);

mediaTest(
  "local text works without weights and never tries a remote agent",
  async () => {
    const { library, input } = await fixture();
    const getPack = vi.spyOn(library, "getPack");
    vi.stubEnv("STICKER_SMITH_EMOJI_MODEL", "/missing/weights");
    const ask = vi
      .spyOn(agents, "askAgent")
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
    expect(getPack).toHaveBeenCalledOnce();
    expect(result.source).toBe("Local text");
    expect(result.assignments).toEqual(
      input.stickerIds.map((stickerId) => ({ stickerId, emojis: ["🥰"] })),
    );
    expect(ask).not.toHaveBeenCalled();
    const saved = await library.getPack(input.packId);
    expect(saved.stickers.slice(1).map((s) => s.emojiList)).toEqual(
      result.assignments.map((a) => a.emojis),
    );
  },
);
