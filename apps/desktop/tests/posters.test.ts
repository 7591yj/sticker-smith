// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { expect, it } from "vitest";
import { createTestLibrary, mediaTest } from "./testLibrary";
import {
  getPoster,
  prunePosters,
} from "../src/main/services/converter/posters";

mediaTest("renders a PNG poster from a WebM sticker", async () => {
  const { generate } = await createTestLibrary();
  const src = generate("preview.webm", "-frames:v", "1", "-c:v", "libvpx-vp9");
  expect((await getPoster(src, "test")).slice(1, 4)).toEqual(
    new Uint8Array([80, 78, 71]),
  );
});

it("prunes only old poster files, leaving unrelated files alone", async () => {
  const { root } = await createTestLibrary();
  const files = ["a", "b", "c"].map((name) => name.repeat(32) + ".png");
  for (const file of [...files, "other.png"])
    await fs.writeFile(path.join(root, file), "poster");
  await fs.utimes(path.join(root, files[0]!), 1, 1);
  await prunePosters(root, 2);
  expect((await fs.readdir(root)).sort()).toEqual([
    ...files.slice(1),
    "other.png",
  ]);
});

mediaTest("preserves transparent pixels in local WebM previews", async () => {
  const { generate } = await createTestLibrary();
  const src = generate(
    "transparent.webm",
    "-frames:v",
    "1",
    "-vf",
    "format=rgba,colorchannelmixer=aa=0.5,format=yuva420p",
    "-c:v",
    "libvpx-vp9",
  );
  const poster = await getPoster(src, "alpha");
  const alpha = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      "pipe:0",
      "-vf",
      "alphaextract",
      "-pix_fmt",
      "gray",
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    { input: poster },
  );
  expect(alpha[0]).toBeGreaterThan(120);
  expect(alpha[0]).toBeLessThan(136);
});
