// @vitest-environment node
import fs from "node:fs/promises";
import path from "node:path";
import { expect, it, vi, afterEach } from "vitest";
import { createTestLibrary } from "./testLibrary";
import { ConverterService } from "../src/main/services/converter/service";
import {
  createPersonalizer,
  prepareReview,
  parsePredictions,
} from "../src/main/services/personalize";
import { personalizeSchema, emojiSchema } from "@sticker-smith/shared";

afterEach(() => vi.unstubAllEnvs());

it("keeps media paths out of IPC and skips the pack read without weights", async () => {
  const input = { packId: "pack", examples: [], targetIds: ["id"] };
  expect(
    personalizeSchema.safeParse({ ...input, path: "file.webm" }).success,
  ).toBe(false);
  vi.stubEnv("STICKER_SMITH_EMOJI_MODEL", "/missing/weights.pt");
  const getPack = vi.fn();
  expect(await createPersonalizer({ getPack })(input)).toBeNull();
  expect(getPack).not.toHaveBeenCalled();
});

it("reads only the union of prediction targets and training examples", async () => {
  const { library } = await createTestLibrary();
  const { id: packId } = await library.createPack({ name: "Pack" });
  vi.stubEnv("STICKER_SMITH_EMOJI_MODEL", process.execPath);
  const getPack = vi.spyOn(library, "getPack");
  const result = await createPersonalizer(library)({
    packId,
    targetIds: ["target", "both"],
    examples: [
      { stickerId: "example", emojis: ["👍"] },
      { stickerId: "both", emojis: ["😂"] },
    ],
  });
  expect(result).toBeNull();
  expect(getPack).toHaveBeenCalledExactlyOnceWith(
    packId,
    new Set(["target", "both", "example"]),
  );
});

it("checks file locations, readiness and current tags before using examples or targets", async () => {
  const { root, library } = await createTestLibrary();
  const pack = await library.createPack({ name: "Pack" });
  const packId = pack.id;
  const files = await Promise.all(
    ["a", "b", "c", "d", "e"].map(async (n) => {
      const filename = path.join(root, n + ".png");
      await fs.writeFile(filename, n);
      return filename;
    }),
  );
  await library.importFiles(packId, files);
  const details = await library.getPack(packId);
  const [correct, stale, missing, escape, valid] = details.stickers;
  for (const item of details.stickers) item.downloadState = "ready";
  correct.emojiList = ["😂"];
  stale.emojiList = ["🥰"];
  missing.downloadState = "missing";
  await fs.mkdir(path.dirname(correct.absolutePath), { recursive: true });
  for (const item of [correct, stale, missing, valid])
    await fs.writeFile(item.absolutePath, "test");
  escape.absolutePath = files[0];
  const request = await prepareReview(details, {
    packId,
    examples: [correct, stale].map((item) => ({
      stickerId: item.id,
      emojis: ["😂"],
    })),
    targetIds: details.stickers.map((item) => item.id),
  });
  expect(request).toEqual({
    examples: [
      { path: await fs.realpath(correct.absolutePath), emojis: ["😂"] },
    ],
    targets: [
      { path: await fs.realpath(valid.absolutePath), stickerId: valid.id },
    ],
  });
});

it("normalizes model output for Telegram and rejects invalid results", () => {
  const parse = (emojis: string[]) =>
    parsePredictions(
      JSON.stringify({
        learned: 1,
        predictions: [{ stickerId: "id", emojis }],
      }),
    );
  expect(
    parse(["❤", "👍"]).predictions[0].emojis.every(
      (e) => emojiSchema.safeParse(e).success,
    ),
  ).toBe(true);
  expect(() => parse(["invalid"])).toThrow();
});

it.skipIf(process.env.STICKER_SMITH_MODEL_TESTS !== "1")(
  "fits the local head and returns three suggestions for an untagged converted WebM",
  async () => {
    const { library, generate } = await createTestLibrary();
    const pack = await library.createPack({ name: "Pack" });
    const packId = pack.id;
    await library.importFiles(
      packId,
      ["a", "b"].map((name) =>
        generate(name + ".webm", "-frames:v", "1", "-c:v", "libvpx-vp9"),
      ),
    );
    const details = await library.getPack(packId);
    const [example, target] = details.stickers;
    await new ConverterService(library).convert({
      packId,
      stickerIds: [example.id, target.id],
    });
    await library.setStickerEmojis({
      packId,
      stickerId: example.id,
      emojis: ["👍"],
    });
    const response = await createPersonalizer(library)({
      packId,
      examples: [{ stickerId: example.id, emojis: ["👍"] }],
      targetIds: [target.id],
    });
    expect(response?.learned).toBe(1);
    expect(response?.predictions).toHaveLength(1);
    expect(response?.predictions[0].emojis).toHaveLength(3);
    expect((await library.getPack(packId)).stickers[1].emojiList).toEqual([]);
  },
  30000,
);
