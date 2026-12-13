import { randomUUID } from "node:crypto";
import type { Socket } from "node:net";
import type { Readable, Writable } from "node:stream";
import type { ReviewConnection } from "@sticker-smith/shared";
import type { ConverterService } from "../services/converter/service";
import type { LibraryService } from "../services/library/service";
import type { TelegramService } from "../services/telegram/service";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { ReviewSession } from "./session";

export function createReviewHost(
  library: LibraryService,
  telegram: TelegramService,
  converter: ConverterService,
  chooseFiles: (name: string) => Promise<string[]>,
  notify: (packId?: string) => void,
  onConnectionChange?: (connected: boolean) => void,
) {
  let current:
    | {
        id: string;
        session: ReviewSession;
        client?: string;
        sampler?: Server;
        close: () => void;
        attached: boolean;
      }
    | undefined;

  function connect(
    input: Readable,
    output: Writable,
    onClose: () => void,
    attached: boolean,
  ) {
    if (current || input.destroyed || input.readableEnded) return false;
    const id = randomUUID();
    const session = new ReviewSession(library, telegram, notify);
    // A client that never initializes must not monopolize the open desktop.
    const deadline = attached ? setTimeout(close, 30_000) : undefined;
    let closeServer: (() => Promise<void>) | undefined;
    function close() {
      if (current?.id !== id) return;
      clearTimeout(deadline);
      current = undefined;
      onConnectionChange?.(false);
      session.close();
      input.off("end", close);
      input.off("close", close);
      input.off("error", close);
      void closeServer?.().catch(() => {});
      notify();
      onClose();
    }

    current = { id, session, close, attached };
    input.once("end", close);
    input.once("close", close);
    input.once("error", close);
    async function start() {
      const [{ createDraftServer }, { StdioServerTransport }] =
        await Promise.all([
          import("./server"),
          import("@modelcontextprotocol/sdk/server/stdio.js"),
        ]);
      if (current?.id !== id) return;
      const server = createDraftServer(session, converter, chooseFiles);
      closeServer = () => server.close();
      server.server.onclose = close;
      server.server.oninitialized = () => {
        if (current?.id !== id) return;
        clearTimeout(deadline);
        current.client =
          server.server.getClientVersion()?.name.slice(0, 80) || "MCP client";
        if (server.server.getClientCapabilities()?.sampling)
          current.sampler = server.server;
        onConnectionChange?.(true);
        notify();
      };
      await server.connect(new StdioServerTransport(input, output));
    }
    void start().catch(close);
    return true;
  }

  function active(connectionId?: string) {
    if (!current?.client || (connectionId && connectionId !== current.id))
      throw Error("The agent connection changed. Reopen Agent access.");
    return current;
  }

  return {
    attach: (socket: Socket) =>
      connect(socket, socket, () => socket.destroy(), true),
    stdio: (onClose: () => void) =>
      connect(process.stdin, process.stdout, onClose, false),
    active,
    state() {
      if (!current?.client) return null;
      return {
        ...current.session.state(),
        connectionId: current.id,
        client: current.client,
        attached: current.attached,
        sampling: !!current.sampler,
      } satisfies ReviewConnection;
    },
    shared: (packId: string) => current?.session.shared(packId),
    revokeSelections: () => current?.session.revokeSelections(),
    revokeAll: () => current?.session.revokeAll(),
    close: () => current?.close(),
  };
}
