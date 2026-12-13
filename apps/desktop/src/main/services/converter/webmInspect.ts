import fs from "node:fs/promises";

export type WebmInspectResult =
  | {
      status: "ok";
      width: number;
      height: number;
      frameCount: number;
      durationSeconds: number;
      fps: number;
      hasAlpha: boolean;
    }
  | { status: "invalid"; reason: string }
  | { status: "ambiguous" };

const EBML_HEADER_ID = 0x1a45dfa3;
const EBML_DOCTYPE_ID = 0x4282;
const SEGMENT_ID = 0x18538067;
const INFO_ID = 0x1549a966;
const TIMESTAMP_SCALE_ID = 0x2ad7b1;
const DURATION_ID = 0x4489;
const TRACKS_ID = 0x1654ae6b;
const TRACK_ENTRY_ID = 0xae;
const TRACK_NUMBER_ID = 0xd7;
const TRACK_TYPE_ID = 0x83;
const CODEC_ID = 0x86;
const DEFAULT_DURATION_ID = 0x23e383;
const CONTENT_ENCODINGS_ID = 0x6d80;
const VIDEO_ID = 0xe0;
const PIXEL_WIDTH_ID = 0xb0;
const PIXEL_HEIGHT_ID = 0xba;
const ALPHA_MODE_ID = 0x53c0;
const CLUSTER_ID = 0x1f43b675;
const SIMPLE_BLOCK_ID = 0xa3;
const BLOCK_GROUP_ID = 0xa0;
const BLOCK_ID = 0xa1;
const BLOCK_ADDITIONS_ID = 0x75a1;

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readElementId(
  buf: Uint8Array,
  offset: number,
  end: number,
): { id: number; next: number } | null {
  if (offset >= end) return null;
  const first = buf[offset]!;
  if (first === 0) return null;
  let mask = 0x80;
  let len = 1;
  while (len <= 4 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 4 || offset + len > end) return null;
  let id = first;
  for (let i = 1; i < len; i++) {
    id = id * 256 + buf[offset + i]!;
  }
  return { id, next: offset + len };
}

function readVintValue(
  buf: Uint8Array,
  offset: number,
  end: number,
): { value: number; unknown: boolean; next: number } | null {
  if (offset >= end) return null;
  const first = buf[offset]!;
  if (first === 0) return null;
  let mask = 0x80;
  let len = 1;
  while (len <= 8 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 8 || offset + len > end) return null;
  const firstVal = first & (mask - 1);
  let value = firstVal;
  let allOnes = firstVal === mask - 1;
  for (let i = 1; i < len; i++) {
    const b = buf[offset + i]!;
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }
  if (!Number.isSafeInteger(value)) return null;
  return { value, unknown: allOnes, next: offset + len };
}

function readUint(buf: Uint8Array, offset: number, size: number): number {
  let value = 0;
  for (let i = 0; i < size; i++) {
    value = value * 256 + buf[offset + i]!;
  }
  return value;
}

function readFloat(buf: Buffer, offset: number, size: number): number | null {
  if (size === 4) return buf.readFloatBE(offset);
  if (size === 8) return buf.readDoubleBE(offset);
  return null;
}

function validateVp9SingleFrame(
  buf: Uint8Array,
  offset: number,
  size: number,
  requireKeyframe: boolean,
  expectedWidth: number,
  expectedHeight: number,
): "ok" | "invalid" | "ambiguous" {
  if (size < 1) return "invalid";
  const b0 = buf[offset]!;
  const frameMarker = (b0 >> 6) & 0x03;
  if (frameMarker !== 2) return "invalid";
  const profileLow = (b0 >> 5) & 1;
  const profileHigh = (b0 >> 4) & 1;
  const profile = profileLow | (profileHigh << 1);
  if (profile === 3) return "ambiguous";

  const showExistingFrame = (b0 >> 3) & 1;
  if (showExistingFrame) {
    return requireKeyframe ? "invalid" : "ok";
  }

  const frameType = (b0 >> 2) & 1; // 0 = keyframe, 1 = interframe
  if (requireKeyframe && frameType !== 0) return "invalid";

  if (frameType === 0) {
    // Profile 0..2 keyframe: byte 0 has all 8 header bits before the 3-byte sync code.
    if (size < 10) return "invalid";
    if (
      buf[offset + 1] !== 0x49 ||
      buf[offset + 2] !== 0x83 ||
      buf[offset + 3] !== 0x42
    ) {
      return "invalid";
    }
    if (profile === 0) {
      // Bitstream after sync code (offset + 4):
      // color_space (3 bits), if != 7 (CS_RGB): color_range (1 bit),
      // then frame_width_minus_1 (16 bits), frame_height_minus_1 (16 bits).
      const b4 = buf[offset + 4]!;
      const colorSpace = (b4 >> 5) & 0x07;
      if (colorSpace !== 7) {
        const b5 = buf[offset + 5]!;
        const b6 = buf[offset + 6]!;
        const b7 = buf[offset + 7]!;
        const b8 = buf[offset + 8]!;
        const widthMinus1 =
          ((b4 & 0x0f) << 12) | (b5 << 4) | ((b6 >> 4) & 0x0f);
        const heightMinus1 =
          ((b6 & 0x0f) << 12) | (b7 << 4) | ((b8 >> 4) & 0x0f);
        if (
          widthMinus1 + 1 !== expectedWidth ||
          heightMinus1 + 1 !== expectedHeight
        ) {
          return "invalid";
        }
      }
    }
  }
  return "ok";
}

function validateVp9Packet(
  buf: Uint8Array,
  offset: number,
  size: number,
  requireKeyframe: boolean,
  expectedWidth: number,
  expectedHeight: number,
): "ok" | "invalid" | "ambiguous" {
  if (size < 1) return "invalid";
  const last = buf[offset + size - 1]!;
  if ((last & 0xe0) === 0xc0) {
    const bytesPerSize = ((last >> 3) & 0x03) + 1;
    const framesInSuperframe = (last & 0x07) + 1;
    const indexSize = 2 + framesInSuperframe * bytesPerSize;
    if (size >= indexSize && buf[offset + size - indexSize] === last) {
      let pos = offset;
      const sizesStart = offset + size - indexSize + 1;
      let total = 0;
      for (let i = 0; i < framesInSuperframe; i++) {
        let frameSize = 0;
        for (let j = 0; j < bytesPerSize; j++) {
          frameSize |= buf[sizesStart + i * bytesPerSize + j]! << (8 * j);
        }
        total += frameSize;
        if (frameSize <= 0 || pos + frameSize > offset + size - indexSize) {
          return "invalid";
        }
        const status = validateVp9SingleFrame(
          buf,
          pos,
          frameSize,
          requireKeyframe && i === 0,
          expectedWidth,
          expectedHeight,
        );
        if (status !== "ok") return status;
        pos += frameSize;
      }
      if (total !== size - indexSize) return "invalid";
      return "ok";
    }
  }
  return validateVp9SingleFrame(
    buf,
    offset,
    size,
    requireKeyframe,
    expectedWidth,
    expectedHeight,
  );
}

export function inspectWebmBuffer(buf: Buffer): WebmInspectResult {
  const len = buf.length;
  if (len < 16) return { status: "invalid", reason: "File too small" };

  // 1. EBML Header
  const headerId = readElementId(buf, 0, len);
  if (!headerId || headerId.id !== EBML_HEADER_ID) {
    return { status: "invalid", reason: "Missing EBML header" };
  }
  const headerSize = readVintValue(buf, headerId.next, len);
  if (!headerSize || headerSize.unknown) return { status: "ambiguous" };
  const headerEnd = headerSize.next + headerSize.value;
  if (headerEnd > len) {
    return { status: "invalid", reason: "Truncated EBML header" };
  }

  let docType: string | null = null;
  let pos = headerSize.next;
  while (pos < headerEnd) {
    const childId = readElementId(buf, pos, headerEnd);
    if (!childId) return { status: "invalid", reason: "Malformed EBML header" };
    const childSize = readVintValue(buf, childId.next, headerEnd);
    if (!childSize || childSize.unknown) return { status: "ambiguous" };
    const childEnd = childSize.next + childSize.value;
    if (childEnd > headerEnd) {
      return { status: "invalid", reason: "Truncated EBML header element" };
    }
    if (childId.id === EBML_DOCTYPE_ID) {
      docType = buf
        .subarray(childSize.next, childEnd)
        .toString("ascii")
        .replace(/\0+$/, "");
    }
    pos = childEnd;
  }
  if (docType !== "webm") {
    return { status: "invalid", reason: "Not a WebM document" };
  }

  // 2. Segment
  const segId = readElementId(buf, headerEnd, len);
  if (!segId || segId.id !== SEGMENT_ID) {
    return { status: "invalid", reason: "Missing WebM Segment" };
  }
  const segSize = readVintValue(buf, segId.next, len);
  if (!segSize) return { status: "invalid", reason: "Malformed Segment size" };
  const segEnd = segSize.unknown ? len : segSize.next + segSize.value;
  if (segEnd > len) {
    return { status: "invalid", reason: "Truncated WebM Segment" };
  }

  let timestampScale = 1_000_000;
  let rawDuration: number | null = null;
  let trackCount = 0;
  let videoTrackNumber: number | null = null;
  let codecId: string | null = null;
  let width = 0;
  let height = 0;
  let defaultDurationNs: number | null = null;
  let hasAlpha = false;
  let frameCount = 0;
  let sawBlockAdditions = false;

  pos = segSize.next;
  while (pos < segEnd) {
    const elId = readElementId(buf, pos, segEnd);
    if (!elId) return { status: "invalid", reason: "Malformed Segment child" };
    const elSize = readVintValue(buf, elId.next, segEnd);
    if (!elSize) return { status: "invalid", reason: "Malformed child size" };
    const elEnd = elSize.unknown ? segEnd : elSize.next + elSize.value;
    if (elEnd > segEnd) {
      return { status: "invalid", reason: "Truncated Segment element" };
    }

    if (elId.id === INFO_ID) {
      let p = elSize.next;
      while (p < elEnd) {
        const id = readElementId(buf, p, elEnd);
        if (!id) return { status: "invalid", reason: "Malformed Info" };
        const sz = readVintValue(buf, id.next, elEnd);
        if (!sz || sz.unknown) return { status: "ambiguous" };
        const end = sz.next + sz.value;
        if (end > elEnd) return { status: "invalid", reason: "Truncated Info" };
        if (id.id === TIMESTAMP_SCALE_ID && sz.value <= 8) {
          timestampScale = readUint(buf, sz.next, sz.value);
        } else if (id.id === DURATION_ID) {
          rawDuration = readFloat(buf, sz.next, sz.value);
        }
        p = end;
      }
    } else if (elId.id === TRACKS_ID) {
      let p = elSize.next;
      while (p < elEnd) {
        const id = readElementId(buf, p, elEnd);
        if (!id) return { status: "invalid", reason: "Malformed Tracks" };
        const sz = readVintValue(buf, id.next, elEnd);
        if (!sz || sz.unknown) return { status: "ambiguous" };
        const end = sz.next + sz.value;
        if (end > elEnd)
          return { status: "invalid", reason: "Truncated Tracks" };
        if (id.id === TRACK_ENTRY_ID) {
          trackCount++;
          if (trackCount > 1) {
            return {
              status: "invalid",
              reason: "Multiple streams are not allowed",
            };
          }
          let tp = sz.next;
          let trackType = 0;
          while (tp < end) {
            const tid = readElementId(buf, tp, end);
            if (!tid)
              return { status: "invalid", reason: "Malformed TrackEntry" };
            const tsz = readVintValue(buf, tid.next, end);
            if (!tsz || tsz.unknown) return { status: "ambiguous" };
            const tend = tsz.next + tsz.value;
            if (tend > end)
              return { status: "invalid", reason: "Truncated TrackEntry" };
            if (tid.id === TRACK_NUMBER_ID && tsz.value <= 8) {
              videoTrackNumber = readUint(buf, tsz.next, tsz.value);
            } else if (tid.id === TRACK_TYPE_ID && tsz.value <= 8) {
              trackType = readUint(buf, tsz.next, tsz.value);
            } else if (tid.id === CODEC_ID) {
              codecId = buf
                .subarray(tsz.next, tend)
                .toString("ascii")
                .replace(/\0+$/, "");
            } else if (tid.id === DEFAULT_DURATION_ID && tsz.value <= 8) {
              defaultDurationNs = readUint(buf, tsz.next, tsz.value);
            } else if (tid.id === CONTENT_ENCODINGS_ID) {
              return { status: "ambiguous" };
            } else if (tid.id === VIDEO_ID) {
              let vp = tsz.next;
              while (vp < tend) {
                const vid = readElementId(buf, vp, tend);
                if (!vid)
                  return { status: "invalid", reason: "Malformed Video" };
                const vsz = readVintValue(buf, vid.next, tend);
                if (!vsz || vsz.unknown) return { status: "ambiguous" };
                const vend = vsz.next + vsz.value;
                if (vend > tend)
                  return { status: "invalid", reason: "Truncated Video" };
                if (vid.id === PIXEL_WIDTH_ID && vsz.value <= 8) {
                  width = readUint(buf, vsz.next, vsz.value);
                } else if (vid.id === PIXEL_HEIGHT_ID && vsz.value <= 8) {
                  height = readUint(buf, vsz.next, vsz.value);
                } else if (vid.id === ALPHA_MODE_ID && vsz.value <= 8) {
                  if (readUint(buf, vsz.next, vsz.value) === 1) hasAlpha = true;
                }
                vp = vend;
              }
            }
            tp = tend;
          }
          if (trackType !== 1 || codecId !== "V_VP9") {
            return {
              status: "invalid",
              reason: "Expected a single VP9 stream",
            };
          }
        }
        p = end;
      }
    } else if (elId.id === CLUSTER_ID) {
      if (trackCount !== 1 || videoTrackNumber === null || !width || !height) {
        return { status: "ambiguous" };
      }
      let p = elSize.next;
      while (p < elEnd) {
        const id = readElementId(buf, p, elEnd);
        if (!id) return { status: "invalid", reason: "Malformed Cluster" };
        // If Cluster had unknown size, stop when we hit another top-level Segment child.
        if (
          elSize.unknown &&
          (id.id === CLUSTER_ID ||
            id.id === TRACKS_ID ||
            id.id === INFO_ID ||
            id.id === 0x1c53bb6b || // Cues
            id.id === 0x1254c367) // Tags
        ) {
          pos = p;
          break;
        }
        const sz = readVintValue(buf, id.next, elEnd);
        if (!sz || sz.unknown) return { status: "ambiguous" };
        const end = sz.next + sz.value;
        if (end > elEnd) {
          return { status: "invalid", reason: "Truncated Cluster element" };
        }

        const inspectBlock = (blockStart: number, blockEnd: number) => {
          const tn = readVintValue(buf, blockStart, blockEnd);
          if (!tn || tn.unknown || tn.value !== videoTrackNumber) {
            return "invalid" as const;
          }
          const payloadStart = tn.next + 3; // 2 bytes relative ts + 1 byte flags
          if (payloadStart >= blockEnd) return "invalid" as const;
          const flags = buf[tn.next + 2]!;
          const lacing = (flags >> 1) & 0x03;
          if (lacing !== 0) return "ambiguous" as const;
          const status = validateVp9Packet(
            buf,
            payloadStart,
            blockEnd - payloadStart,
            frameCount === 0,
            width,
            height,
          );
          if (status !== "ok") return status;
          frameCount++;
          return "ok" as const;
        };

        if (id.id === SIMPLE_BLOCK_ID) {
          const st = inspectBlock(sz.next, end);
          if (st === "invalid")
            return { status: "invalid", reason: "Corrupt VP9 SimpleBlock" };
          if (st === "ambiguous") return { status: "ambiguous" };
        } else if (id.id === BLOCK_GROUP_ID) {
          let bp = sz.next;
          while (bp < end) {
            const bid = readElementId(buf, bp, end);
            if (!bid)
              return { status: "invalid", reason: "Malformed BlockGroup" };
            const bsz = readVintValue(buf, bid.next, end);
            if (!bsz || bsz.unknown) return { status: "ambiguous" };
            const bend = bsz.next + bsz.value;
            if (bend > end)
              return { status: "invalid", reason: "Truncated BlockGroup" };
            if (bid.id === BLOCK_ID) {
              const st = inspectBlock(bsz.next, bend);
              if (st === "invalid")
                return { status: "invalid", reason: "Corrupt VP9 Block" };
              if (st === "ambiguous") return { status: "ambiguous" };
            } else if (bid.id === BLOCK_ADDITIONS_ID) {
              sawBlockAdditions = true;
            }
            bp = bend;
          }
        }
        p = end;
      }
      if (elSize.unknown && p < elEnd) {
        continue;
      }
    }

    pos = elEnd;
  }

  if (
    trackCount !== 1 ||
    codecId !== "V_VP9" ||
    !width ||
    !height ||
    frameCount <= 0
  ) {
    return { status: "invalid", reason: "Incomplete WebM video stream" };
  }

  if (rawDuration === null || !(rawDuration > 0)) {
    return { status: "ambiguous" };
  }
  const durationSeconds = (rawDuration * timestampScale) / 1e9;
  if (!(durationSeconds > 0)) return { status: "ambiguous" };

  // Duration may stop at the last timestamp, omitting one frame interval.
  if (!defaultDurationNs) return { status: "ambiguous" };
  const fps = Math.round((1e9 / defaultDurationNs) * 1e4) / 1e4;

  return {
    status: "ok",
    width,
    height,
    frameCount,
    durationSeconds,
    fps,
    hasAlpha: hasAlpha || sawBlockAdditions,
  };
}

/**
 * Fast, pure-JS check for whether a source image/media file has exactly 1 frame.
 * Returns true if confirmed 1 frame, false if confirmed >1 frame or invalid,
 * or null if the format requires ffprobe (e.g. MP4 or unusual container).
 */
export async function checkSingleFrameSourceFast(
  sourcePath: string,
): Promise<boolean | null> {
  const lower = sourcePath.toLowerCase();

  if (lower.endsWith(".png")) {
    const handle = await fs.open(sourcePath, "r");
    try {
      // acTL chunk in APNG must appear before the first IDAT chunk.
      const chunk = Buffer.alloc(65536);
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, 0);
      if (bytesRead < 33 || !chunk.subarray(0, 8).equals(PNG_SIG)) return null;
      let offset = 8;
      while (offset + 12 <= bytesRead) {
        const dataLen = chunk.readUInt32BE(offset);
        const type = chunk.subarray(offset + 4, offset + 8).toString("ascii");
        if (type === "acTL") {
          if (dataLen >= 4 && offset + 12 <= bytesRead) {
            return chunk.readUInt32BE(offset + 8) === 1;
          }
          return null;
        }
        if (type === "IDAT") return true;
        offset += 12 + dataLen;
      }
      return null;
    } finally {
      await handle.close();
    }
  }

  if (lower.endsWith(".webp")) {
    const handle = await fs.open(sourcePath, "r");
    try {
      const header = Buffer.alloc(32);
      const { bytesRead } = await handle.read(header, 0, header.length, 0);
      if (
        bytesRead < 21 ||
        header.subarray(0, 4).toString("ascii") !== "RIFF" ||
        header.subarray(8, 12).toString("ascii") !== "WEBP"
      ) {
        return null;
      }
      const chunkType = header.subarray(12, 16).toString("ascii");
      if (chunkType === "VP8 " || chunkType === "VP8L") return true;
      if (chunkType === "VP8X") {
        const flags = header[20]!;
        if ((flags & 0x02) === 0) return true;
        // Animated WebP: count ANMF chunks to check if > 1 frame.
        if ((await handle.stat()).size > 4 * 1024 * 1024) return null;
        const full = await fs.readFile(sourcePath);
        let pos = 12;
        let anmfCount = 0;
        while (pos + 8 <= full.length) {
          const tag = full.subarray(pos, pos + 4).toString("ascii");
          const size = full.readUInt32LE(pos + 4);
          if (tag === "ANMF") {
            anmfCount++;
            if (anmfCount > 1) return false;
          }
          pos += 8 + size + (size & 1);
        }
        return anmfCount === 1;
      }
      return null;
    } finally {
      await handle.close();
    }
  }

  if (lower.endsWith(".gif")) {
    if ((await fs.stat(sourcePath)).size > 4 * 1024 * 1024) return null;
    const buf = await fs.readFile(sourcePath);
    if (buf.length < 14) return null;
    const sig = buf.subarray(0, 6).toString("ascii");
    if (sig !== "GIF87a" && sig !== "GIF89a") return null;
    const packed = buf[10]!;
    let pos = 13;
    if (packed & 0x80) {
      pos += 3 * (1 << ((packed & 0x07) + 1));
    }
    let frames = 0;
    while (pos < buf.length) {
      const block = buf[pos++]!;
      if (block === 0x3b) break; // Trailer
      if (block === 0x2c) {
        // Image Descriptor
        frames++;
        if (frames > 1) return false;
        if (pos + 9 > buf.length) return null;
        const imgPacked = buf[pos + 8]!;
        pos += 9;
        if (imgPacked & 0x80) {
          pos += 3 * (1 << ((imgPacked & 0x07) + 1));
        }
        pos++; // LZW minimum code size
        while (pos < buf.length) {
          const subLen = buf[pos++]!;
          if (subLen === 0) break;
          pos += subLen;
        }
      } else if (block === 0x21) {
        // Extension
        if (pos >= buf.length) return null;
        pos++; // Extension label
        while (pos < buf.length) {
          const subLen = buf[pos++]!;
          if (subLen === 0) break;
          pos += subLen;
        }
      } else {
        return null;
      }
    }
    return frames === 1;
  }

  if (lower.endsWith(".webm")) {
    const stat = await fs.stat(sourcePath);
    if (stat.size > 4 * 1024 * 1024) return null;
    const buf = await fs.readFile(sourcePath);
    const info = inspectWebmBuffer(buf);
    if (info.status === "ok") return info.frameCount === 1;
    return null;
  }

  return null;
}
