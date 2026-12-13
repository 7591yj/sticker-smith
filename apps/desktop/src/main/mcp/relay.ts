import { createHash, randomUUID } from "node:crypto";
import { createConnection, createServer, type Socket } from "node:net";
import type { Readable, Writable } from "node:stream";
import { z } from "zod";

// Only Electron's single-instance handoff carries the nonce. Neither argv nor
// a shared discovery file contains it. Never accept a caller-supplied path.
const handoff = z.object({ stickerSmithMcp: z.string().uuid() }).strict();
function endpoint(nonce: string) {
  const id = createHash("sha256").update(nonce).digest("hex").slice(0, 40);
  return process.platform === "win32"
    ? `\\\\.\\pipe\\sticker-smith-${id}`
    : `/tmp/sticker-smith-${id}.sock`;
}

export function createRelay(
  input: Readable,
  output: Writable,
  finish: (error?: string) => void,
) {
  const nonce = randomUUID();
  let peer: Socket | undefined;
  let stopped = false;
  const timeout = setTimeout(
    () => stop("Sticker Smith did not respond."),
    10000,
  );

  function dispose() {
    stopped = true;
    clearTimeout(timeout);
    if (listener.listening) listener.close();
    peer?.destroy();
    output.off("error", closed);
    input.off("error", closed);
    input.off("end", closed);
  }

  function stop(error?: string) {
    if (stopped) return;
    dispose();
    finish(error);
  }

  const closed = () => stop();
  const listener = createServer((socket) => {
    if (stopped || peer) return socket.destroy();
    peer = socket;
    listener.close();
    socket.on("error", () => stop("Lost the desktop connection."));
    socket.once("close", closed);
    socket.once("end", closed);
    // Read a fixed-size greeting before forwarding any client data. Handles
    // fragmented reads and leaves subsequent bytes for the MCP stream.
    function greet() {
      const bytes: Buffer | null = socket.read(nonce.length + 1);
      if (!bytes) return;
      socket.off("readable", greet);
      if (bytes.toString() === nonce + "0")
        return stop("Sticker Smith already has an active MCP client.");
      if (bytes.toString() !== nonce + "1")
        return stop("Could not verify the desktop connection.");
      clearTimeout(timeout);
      socket.pipe(output, { end: false });
      input.pipe(socket);
    }
    socket.on("readable", greet);
  });
  input.once("end", closed);
  input.once("error", closed);
  output.once("error", closed);
  listener.on("error", () => stop("Could not open the local MCP pipe."));
  listener.listen(endpoint(nonce));
  return { data: { stickerSmithMcp: nonce }, dispose };
}

export function acceptRelay(
  data: unknown,
  attach: (socket: Socket) => boolean,
) {
  const request = handoff.safeParse(data);
  if (!request.success) return;
  const nonce = request.data.stickerSmithMcp;
  const socket = createConnection(endpoint(nonce));
  socket.on("error", () => socket.destroy());
  socket.once("connect", () => {
    if (!attach(socket)) socket.end(nonce + "0");
    else socket.write(nonce + "1");
  });
  return socket;
}
