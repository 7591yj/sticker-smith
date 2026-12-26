// @vitest-environment node
import fs from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CreateMessageRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { expect, onTestFinished, vi } from "vitest";
import { createTestLibrary, mediaTest } from "./testLibrary";
import { ConverterService } from "../src/main/services/converter/service";
import { sampleImport } from "../src/main/mcp/sampleImport";

mediaTest(
  "samples numbered, converted previews over MCP without saving or exposing draft metadata",
  async () => {
    const { library, generate } = await createTestLibrary();
    const { id: packId } = await library.createPack({
      name: "Private project",
    });
    const file = generate(
      "private-file.webm",
      "-t",
      "0.2",
      "-c:v",
      "libvpx-vp9",
    );
    const { imported } = await library.importFiles(packId, [file, file]);
    const { pack, stickers } = await new ConverterService(library).convert({
      packId,
      stickerIds: imported.map((s) => s.id),
    });
    const stickerIds = [stickers[0]!.id];
    const client = new Client(
      { name: "test", version: "1" },
      { capabilities: { sampling: {} } },
    );
    const server = new Server({ name: "desktop", version: "1" });
    const [left, right] = InMemoryTransport.createLinkedPair();
    const answer = vi.fn(() => JSON.stringify({ "1": ["😄", "🥳"] }));
    client.setRequestHandler(CreateMessageRequestSchema, async ({ params }) => {
      expect(params.messages).toHaveLength(2);
      expect(params.messages[1].content).toMatchObject({
        type: "image",
        mimeType: "image/png",
      });
      for (const value of [pack.name, "private-file", packId, stickerIds[0]])
        expect(JSON.stringify(params)).not.toContain(value);
      return {
        role: "assistant",
        model: "test",
        content: { type: "text", text: answer() },
      };
    });
    await server.connect(right);
    await client.connect(left);
    onTestFinished(async () => {
      await client.close();
      await server.close();
    });
    const request = {
      packId,
      stickerIds,
      revision: pack.updatedAt,
      connectionId: crypto.randomUUID(),
    };
    const run = (signal = new AbortController().signal) =>
      sampleImport(library, server, request, signal);
    const stat = vi.spyOn(fs, "stat");
    expect(await run()).toEqual([
      { stickerId: stickerIds[0], emojis: ["😄", "🥳"] },
    ]);
    expect(stat).not.toHaveBeenCalledWith(stickers[1]!.absolutePath);
    expect((await library.getPack(packId)).stickers[0].emojiList).toEqual([]);
    answer.mockReturnValueOnce('{"1":["invalid"]}');
    await expect(run()).rejects.toThrow();
    await expect(run(AbortSignal.abort())).rejects.toThrow();
    await library.setStickerEmojis({
      packId,
      stickerId: stickerIds[0],
      emojis: ["💚"],
    });
    await expect(run()).rejects.toThrow(/changed/);
    expect(answer).toHaveBeenCalledTimes(2);
  },
  30000,
);

mediaTest(
  "skips newly tagged media without losing other MCP batches",
  async () => {
    const { library, generate } = await createTestLibrary();
    const { id: packId } = await library.createPack({ name: "Sample" });
    const file = generate("file.webm", "-t", "0.2", "-c:v", "libvpx-vp9");
    const { imported } = await library.importFiles(packId, Array(8).fill(file));
    const stickerIds = imported.map((item) => item.id);
    const { pack } = await new ConverterService(library).convert({
      packId,
      stickerIds,
    });
    const client = new Client(
      { name: "test", version: "1" },
      { capabilities: { sampling: {} } },
    );
    const server = new Server({ name: "desktop", version: "1" });
    const [left, right] = InMemoryTransport.createLinkedPair();
    const sizes: number[] = [];
    client.setRequestHandler(CreateMessageRequestSchema, async ({ params }) => {
      const count = params.messages.length - 1;
      sizes.push(count);
      if (sizes.length === 1)
        await library.setStickerEmojis({
          packId,
          stickerId: stickerIds[6],
          emojis: ["🎉"],
        });
      const picks = Object.fromEntries(
        Array.from({ length: count }, (_, i) => [i + 1, ["😃"]]),
      );
      return {
        role: "assistant",
        model: "test",
        content: { type: "text", text: JSON.stringify(picks) },
      };
    });
    await server.connect(right);
    await client.connect(left);
    onTestFinished(async () => {
      await client.close();
      await server.close();
    });
    const result = await sampleImport(
      library,
      server,
      {
        packId,
        stickerIds,
        revision: pack.updatedAt,
        connectionId: crypto.randomUUID(),
      },
      new AbortController().signal,
    );
    expect(sizes).toEqual([6, 1]);
    expect(result.map((item) => item.stickerId)).toEqual(
      stickerIds.filter((_, i) => i !== 6),
    );
  },
  30000,
);
