import fs from "node:fs/promises";

// ffprobe reports Matroska and WebM under the same demuxer. Check EBML DocType too.
const ebml = Buffer.from("1a45dfa3", "hex");
const webm = Buffer.from("4282847765626d", "hex");

export async function hasWebmHeader(file: string) {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(256);
    const { bytesRead } = await handle.read(buffer);
    return (
      buffer.subarray(0, 4).equals(ebml) &&
      buffer.subarray(0, bytesRead).includes(webm)
    );
  } finally {
    await handle.close();
  }
}
