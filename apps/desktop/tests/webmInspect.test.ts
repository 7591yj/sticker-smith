// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  checkSingleFrameSourceFast,
  inspectWebmBuffer,
} from "../src/main/services/converter/webmInspect";
import { mediaTest } from "./testLibrary";
import { resolveBackendCommand } from "../src/main/services/converter/backendResolver";
import { validateOutput } from "../src/main/services/converter/validate";

async function makeTempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "webm-inspect-"));
  onTestFinished(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

describe("webmInspect", () => {
  it("rejects empty, truncated, and non-WebM buffers", () => {
    expect(inspectWebmBuffer(Buffer.alloc(0)).status).toBe("invalid");
    expect(inspectWebmBuffer(Buffer.from("not a webm at all!")).status).toBe(
      "invalid",
    );
    // Valid EBML header with DocType=matroska instead of webm
    const mkv = Buffer.from(
      "1a45dfa38b4282886d6174726f736b611853806780",
      "hex",
    );
    expect(inspectWebmBuffer(mkv).status).toBe("invalid");
  });

  mediaTest(
    "inspects VP9 headers and detects alpha and structural corruption",
    async () => {
      const dir = await makeTempDir();
      const opaque = path.join(dir, "opaque.webm");
      const alpha = path.join(dir, "alpha.webm");
      const vp8 = path.join(dir, "vp8.webm");
      const withAudio = path.join(dir, "audio.webm");

      execFileSync("ffmpeg", [
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=512x288:r=30:d=1",
        "-an",
        "-c:v",
        "libvpx-vp9",
        "-deadline",
        "realtime",
        "-cpu-used",
        "8",
        "-b:v",
        "256K",
        "-crf",
        "30",
        "-pix_fmt",
        "yuv420p",
        opaque,
      ]);
      execFileSync("ffmpeg", [
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=512x288:r=30:d=0.5",
        "-an",
        "-c:v",
        "libvpx-vp9",
        "-deadline",
        "realtime",
        "-cpu-used",
        "8",
        "-b:v",
        "256K",
        "-crf",
        "30",
        "-pix_fmt",
        "yuva420p",
        alpha,
      ]);
      execFileSync("ffmpeg", [
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=512x288:r=25:d=0.2",
        "-an",
        "-c:v",
        "libvpx",
        vp8,
      ]);
      execFileSync("ffmpeg", [
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=512x288:r=25:d=0.2",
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
        withAudio,
      ]);

      const opaqueBuf = await fs.readFile(opaque);
      const opaqueRes = inspectWebmBuffer(opaqueBuf);
      expect(opaqueRes).toEqual({
        status: "ok",
        width: 512,
        height: 288,
        frameCount: 30,
        durationSeconds: expect.closeTo(1, 1),
        fps: 30,
        hasAlpha: false,
      });

      const alphaBuf = await fs.readFile(alpha);
      const alphaRes = inspectWebmBuffer(alphaBuf);
      expect(alphaRes).toMatchObject({
        status: "ok",
        width: 512,
        height: 288,
        frameCount: 15,
        fps: 30,
        hasAlpha: true,
      });

      // Truncated WebM fails closed
      expect(
        inspectWebmBuffer(opaqueBuf.subarray(0, opaqueBuf.length - 12)).status,
      ).toBe("invalid");

      // Corrupt VP9 sync code fails closed
      const corrupted = Buffer.from(opaqueBuf);
      const syncIdx = corrupted.indexOf(Buffer.from([0x49, 0x83, 0x42]));
      expect(syncIdx).toBeGreaterThan(0);
      const command = await resolveBackendCommand();
      await validateOutput(opaque, "sticker", command);
      // Keep the header and byte count intact but destroy the compressed picture.
      const damaged = Buffer.from(opaqueBuf);
      damaged.fill(0, syncIdx + 12, syncIdx + 1500);
      expect(inspectWebmBuffer(damaged).status).toBe("ok");
      await fs.writeFile(opaque, damaged);
      await expect(
        validateOutput(opaque, "sticker", command),
      ).rejects.toThrow(/^Could not decode WebM$/);

      // No DefaultDuration, and Duration ends at the last frame timestamp.
      const short = Buffer.from(alphaBuf);
      const duration = short.indexOf(Buffer.from("448988", "hex"));
      const defaultDuration = short.indexOf(Buffer.from("23e38384", "hex"));
      expect(duration).toBeGreaterThan(0);
      expect(defaultDuration).toBeGreaterThan(0);
      short.writeDoubleBE((14 * 1000) / 30, duration + 3);
      // Replace the 8-byte DefaultDuration element with an equal-sized EBML Void.
      short.set([0xec, 0x86], defaultDuration);
      expect(inspectWebmBuffer(short).status).toBe("ambiguous");
      await fs.writeFile(alpha, short);
      await expect(validateOutput(alpha, "sticker", command)).resolves.toBe(
        short.length,
      );

      corrupted[syncIdx] = 0x00;
      expect(inspectWebmBuffer(corrupted).status).toBe("invalid");

      // VP8 and audio streams fail closed
      expect(inspectWebmBuffer(await fs.readFile(vp8)).status).toBe("invalid");
      expect(inspectWebmBuffer(await fs.readFile(withAudio)).status).toBe(
        "invalid",
      );
    },
    30000,
  );

  mediaTest(
    "detects single-frame vs animated PNG, WebP, and GIF sources without ffprobe",
    async () => {
      const dir = await makeTempDir();
      const stillPng = path.join(dir, "still.png");
      const animWebp = path.join(dir, "anim.webp");
      const stillWebp = path.join(dir, "still.webp");
      const animGif = path.join(dir, "anim.gif");
      const stillGif = path.join(dir, "still.gif");

      execFileSync("ffmpeg", [
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=64x64:d=0.1",
        "-frames:v",
        "1",
        stillPng,
      ]);
      execFileSync("ffmpeg", [
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=64x64:r=5:d=0.6",
        "-c:v",
        "libwebp_anim",
        animWebp,
      ]);
      execFileSync("ffmpeg", [
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=green:s=64x64:d=0.1",
        "-frames:v",
        "1",
        stillWebp,
      ]);
      execFileSync("ffmpeg", [
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=64x64:r=5:d=0.6",
        animGif,
      ]);
      execFileSync("ffmpeg", [
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=yellow:s=64x64:d=0.1",
        "-frames:v",
        "1",
        stillGif,
      ]);

      expect(await checkSingleFrameSourceFast(stillPng)).toBe(true);
      expect(await checkSingleFrameSourceFast(stillWebp)).toBe(true);
      expect(await checkSingleFrameSourceFast(animWebp)).toBe(false);
      expect(await checkSingleFrameSourceFast(stillGif)).toBe(true);
      expect(await checkSingleFrameSourceFast(animGif)).toBe(false);
    },
    30000,
  );
});
