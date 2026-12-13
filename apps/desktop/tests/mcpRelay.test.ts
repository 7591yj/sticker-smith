// @vitest-environment node
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import { expect, it, onTestFinished, vi } from "vitest";
import { createTestLibrary } from "./testLibrary";
import { createReviewHost } from "../src/main/mcp/host";
import { acceptRelay, createRelay } from "../src/main/mcp/relay";
import { ConverterService } from "../src/main/services/converter/service";
import { TelegramService } from "../src/main/services/telegram/service";

async function desktop() {
  const { library, settings } = await createTestLibrary();
  const pack = await library.createPack({ name: "Shared project" });
  const connectionChanged = vi.fn();
  const host = createReviewHost(
    library,
    new TelegramService(settings, library),
    new ConverterService(library),
    vi.fn(async () => []),
    vi.fn(),
    connectionChanged,
  );
  onTestFinished(host.close);
  const launch = () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const done = vi.fn();
    const relay = createRelay(input, output, done);
    const lines = createInterface({ input: output })[Symbol.asyncIterator]();
    const socket = acceptRelay(relay.data, host.attach);
    onTestFinished(() => {
      relay.dispose();
      socket?.destroy();
      output.end();
    });
    let id = 0;
    async function request(method: string, params: object) {
      input.write(
        JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n",
      );
      const response = await lines.next();
      if (response.done) throw Error("Connection closed");
      return JSON.parse(response.value) as unknown;
    }
    async function init(name: string) {
      expect(
        await request("initialize", {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name, version: "1" },
        }),
      ).toMatchObject({ result: { serverInfo: { name: "sticker-smith" } } });
      input.write(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/initialized",
        }) + "\n",
      );
      await vi.waitFor(() => expect(host.state()?.client).toBe(name));
    }
    return { input, done, init, request };
  };
  return { library, pack, host, launch, connectionChanged };
}

it("attaches to the desktop writer, rejects a second client and starts fresh on reconnect", async () => {
  const { library, pack, host, launch, connectionChanged } = await desktop();
  const first = launch();
  await first.init("first");
  expect(connectionChanged).toHaveBeenLastCalledWith(true);
  const previous = host.active();
  const packId = pack.id;
  previous.session.setAccess({ packId, access: "media" });
  const other = launch();
  await vi.waitFor(() =>
    expect(other.done).toHaveBeenCalledWith(
      expect.stringContaining("active MCP client"),
    ),
  );
  expect(host.state()?.client).toBe("first");

  const change = {
    name: "rename_draft",
    arguments: {
      packId,
      revision: pack.updatedAt,
      name: "From the agent",
      requestId: "edit",
    },
  };
  await first.request("tools/call", change);
  const details = await library.getPack(packId);
  expect(details.pack.name).toBe("From the agent");
  const plan = previous.session.prepare(
    previous.session.grant(packId),
    details,
    "sample_pack",
  );
  first.input.end();
  await vi.waitFor(() => expect(host.state()).toBeNull());
  expect(connectionChanged).toHaveBeenLastCalledWith(false);
  expect(previous.session.shared(packId)).toBe(false);
  expect(plan.status).toBe("expired");

  const second = launch();
  await second.init("next");
  expect(host.state()).toMatchObject({ attached: true, grants: [], plans: [] });
  expect(() => host.active(previous.id)).toThrow(/connection changed/);
  await expect(host.active().session.inspect(plan.planId)).rejects.toThrow(
    /no longer available/,
  );
  expect(
    await second.request("tools/call", {
      name: "list_projects",
      arguments: {},
    }),
  ).toMatchObject({ result: { content: [{ text: "[]" }] } });
  expect(await second.request("tools/call", change)).toMatchObject({
    result: { isError: true },
  });
  host.active().close();
  await vi.waitFor(() => expect(second.done).toHaveBeenCalledOnce());
  expect(host.state()).toBeNull();
  expect((await library.getPack(packId)).pack.name).toBe("From the agent");
});

it("ignores unrelated second launches and unexpected connection parameters", () => {
  const attach = vi.fn();
  expect(acceptRelay({}, attach)).toBeUndefined();
  expect(acceptRelay({ stickerSmithMcp: "invalid" }, attach)).toBeUndefined();
  expect(
    acceptRelay(
      { stickerSmithMcp: crypto.randomUUID(), path: "other" },
      attach,
    ),
  ).toBeUndefined();
  expect(attach).not.toHaveBeenCalled();
});
