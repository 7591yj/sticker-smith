// @vitest-environment node
import fs from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it, onTestFinished, vi } from "vitest";
import { z } from "zod";
import { createTestLibrary, mediaTest, tags } from "./testLibrary";
import { createDraftServer } from "../src/main/mcp/server";
import { ReviewSession } from "../src/main/mcp/session";
import { ConverterService } from "../src/main/services/converter/service";
import { TelegramService } from "../src/main/services/telegram/service";
import { TelegramTdlibService } from "../src/main/services/telegram/tdlib/service";
import {
  TelegramAuthService,
  createDefaultState,
} from "../src/main/services/telegram/auth/service";
import { mapStickerSet } from "../src/main/services/telegram/tdlib/stickerMapping";
import { TelegramMirrorService } from "../src/main/services/telegram/mirror/service";

async function fixture() {
  const { root, library, settings, generate } = await createTestLibrary();
  const pack = await library.createPack({ name: "Sample" });
  const packId = pack.id;
  const tdlibService = new TelegramTdlibService();
  const telegram = new TelegramService(settings, library, { tdlibService });
  const connected = vi
    .spyOn(TelegramAuthService.prototype, "requireConnectedState")
    .mockRejectedValue(Error("offline"));
  const user = { id: 42, displayName: "Private name", username: null };
  const identity = vi
    .spyOn(tdlibService, "getSessionUser")
    .mockResolvedValue(user);
  const connect = () =>
    connected.mockResolvedValue({ ...createDefaultState(), sessionUser: user });
  const check = vi
    .spyOn(tdlibService, "checkStickerSetName")
    .mockResolvedValue();
  const create = vi
    .spyOn(tdlibService, "createNewStickerSet")
    .mockResolvedValue("91");
  const remote = mapStickerSet({
    id: "91",
    name: "sample_pack",
    title: "Sample",
    emojis: [{ emojis: tags }],
    stickers: [
      {
        format: { _: "stickerFormatWebm" },
        sticker: { remote: { unique_id: "1", id: "remote-1" } },
      },
    ],
  });
  const getRemote = vi
    .spyOn(tdlibService, "getStickerSet")
    .mockResolvedValue(remote);
  const session = new ReviewSession(library, telegram, vi.fn());
  const converter = new ConverterService(library);
  const choose = vi.fn(async () => Array<string>());
  const server = createDraftServer(session, converter, choose);
  const client = new Client({ name: "test", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  await server.connect(right);
  await client.connect(left);
  onTestFinished(async () => {
    await client.close();
    await server.close();
  });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args });
    const text = z
      .array(z.object({ text: z.string() }))
      .parse(response.content)[0]!.text;
    if (response.isError) throw Error(text);
    return JSON.parse(text) as unknown;
  };
  const share = (access: "none" | "media" | "draft" | "suggest" = "draft") =>
    session.setAccess({ packId, access });
  const prepare = async (requestId = "review") => {
    const revision = (await library.getPack(packId)).pack.updatedAt;
    return z.object({ planId: z.string() }).parse(
      await call("prepare_release", {
        packId,
        revision,
        requestId,
        shortName: "sample_pack",
      }),
    ).planId;
  };
  return {
    root,
    library,
    pack,
    packId,
    generate,
    session,
    converter,
    client,
    choose,
    call,
    share,
    prepare,
    connected,
    connect,
    identity,
    create,
    check,
    remote,
    getRemote,
    tdlibService,
    telegram,
  };
}

it("skips library scans before sharing and after the last selection expires", async () => {
  const { library, session, packId, call } = await fixture();
  const listPacks = vi.spyOn(library, "listPacks");
  expect(await call("list_projects")).toEqual([]);
  expect(listPacks).not.toHaveBeenCalled();

  session.setAccess({
    packId,
    access: "selected",
    revision: "outdated",
    stickerIds: ["selected"],
  });
  expect(await call("list_projects")).toEqual([]);
  expect(session.shared(packId)).toBe(false);
  expect(listPacks).toHaveBeenCalledTimes(1);

  expect(await call("list_projects")).toEqual([]);
  expect(listPacks).toHaveBeenCalledTimes(1);
});

it("exposes only draft tools and checks access again on replay, job lookup and media", async () => {
  const {
    root,
    library,
    pack,
    packId,
    share,
    call,
    client,
    converter,
    choose,
    session,
  } = await fixture();
  const other = await library.createPack({ name: "Private" });
  const names = (await client.listTools()).tools.map((t) => t.name);
  expect(names).toEqual([
    "list_projects",
    "inspect_project",
    "read_media",
    "preview_stickers",
    "suggest_emojis",
    "stage_import",
    "check_job",
    "rename_draft",
    "set_emojis",
    "reorder_sticker",
    "validate_draft",
    "prepare_release",
  ]);
  expect(await call("list_projects")).toEqual([]);
  share();
  await expect(call("inspect_project", { packId: other.id })).rejects.toThrow(
    /access/,
  );
  expect(await call("list_projects")).toEqual([
    { packId, name: pack.name, revision: pack.updatedAt, source: "local" },
  ]);
  const file = path.join(root, "private-name.png");
  await fs.writeFile(file, "fixture");
  choose.mockResolvedValue([file]);
  const convert = vi
    .spyOn(converter, "convert")
    .mockRejectedValue(Error("private path"));
  const input = { packId, revision: pack.updatedAt, requestId: "stage" };
  await expect(
    call("stage_import", { ...input, filePaths: [file] }),
  ).rejects.toThrow();
  expect(choose).not.toHaveBeenCalled();
  const [first, repeat] = await Promise.all([
    call("stage_import", input),
    call("stage_import", input),
  ]);
  expect(first).toEqual(repeat);
  expect(choose).toHaveBeenCalledTimes(1);
  expect(convert).toHaveBeenCalledTimes(1);
  const { jobId, stickerIds } = z
    .object({ jobId: z.string(), stickerIds: z.array(z.string()) })
    .parse(first);
  expect(await call("check_job", { jobId })).toMatchObject({
    status: "failed",
  });
  expect(JSON.stringify(await call("inspect_project", { packId }))).not.toMatch(
    /private|webm|path|telegram|sha256/i,
  );
  await expect(
    call("read_media", { packId, stickerId: stickerIds[0] }),
  ).rejects.toThrow(/permission/);
  share("none");
  share();
  await expect(call("stage_import", input)).rejects.toThrow();
  await expect(call("check_job", { jobId })).rejects.toThrow();
  session.close();
  expect(await call("list_projects")).toEqual([]);
});

it("serializes revisions with desktop edits, and rejects a reused key with different arguments", async () => {
  const { pack, packId, library, call, share } = await fixture();
  share();
  const change = {
    packId,
    revision: pack.updatedAt,
    name: "New",
    requestId: "a",
  };
  const results = await Promise.allSettled([
    call("rename_draft", change),
    call("rename_draft", { ...change, name: "Other", requestId: "b" }),
  ]);
  expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  await expect(
    call("rename_draft", { ...change, name: "Collision" }),
  ).rejects.toThrow(/already used/);
  const previous = (await library.getPack(packId)).pack.updatedAt;
  await library.renamePack({ packId, name: "Desktop" });
  await expect(
    call("rename_draft", { ...change, revision: previous, requestId: "c" }),
  ).rejects.toThrow(/changed/);
  expect((await library.getPack(packId)).pack.name).toBe("Desktop");
});

it("refreshes review state alone for access changes and the pack for edits", async () => {
  const { session, packId, pack, library, share, call } = await fixture();
  const notify = vi.mocked(session.notify);
  share();
  const grant = session.grant(packId);
  const details = await library.getPack(packId);
  const plan = session.prepare(grant, details, "sample_pack");
  notify.mockClear();
  share("media");
  expect(plan.status).toBe("expired");
  expect(() => session.check(grant)).toThrow("Access changed");
  share("none");
  share();
  expect(notify.mock.calls).toEqual([[], [], []]);

  await call("rename_draft", {
    packId,
    revision: pack.updatedAt,
    name: "Updated",
    requestId: "rename",
  });
  expect(notify).toHaveBeenLastCalledWith(packId);
  session.close();
  expect(notify).toHaveBeenLastCalledWith();
  expect(session.shared(packId)).toBe(false);
});

it("revocation during the file picker cancels the import without disclosing paths", async () => {
  const { pack, packId, library, share, choose, call } = await fixture();
  share();
  choose.mockImplementation(async () => {
    share("none");
    return ["/private.png"];
  });
  await expect(
    call("stage_import", {
      packId,
      revision: pack.updatedAt,
      requestId: "stage",
    }),
  ).rejects.toThrow("Access changed");
  expect((await library.getPack(packId)).stickers).toEqual([]);
});

async function ready(count = 1) {
  const f = await fixture();
  const file = f.generate("sample.webm", "-t", "0.2", "-c:v", "libvpx-vp9");
  const { packId } = f;
  const { imported } = await f.library.importFiles(
    packId,
    Array.from({ length: count }, () => file),
  );
  const stickerIds = imported.map((s) => s.id);
  const details = await f.converter.convert({ packId, stickerIds });
  f.share();
  const revision = details.pack.updatedAt;
  await f.call("set_emojis", {
    packId,
    stickerIds,
    emojis: tags,
    revision,
    requestId: "tags",
  });
  return { ...f, file, sticker: details.stickers[0]! };
}

mediaTest(
  "skips sticker stats for the import picker and final validation revision check",
  async () => {
    const { packId, library, call, choose } = await ready(3);
    const { pack, stickers } = await library.getPack(packId);
    const revision = pack.updatedAt;
    const stat = vi.spyOn(fs, "stat");
    const mediaStats = () =>
      stickers.map(
        (item) =>
          stat.mock.calls.filter(([file]) => file === item.absolutePath).length,
      );

    await expect(
      call("stage_import", { packId, revision, requestId: "cancel" }),
    ).rejects.toThrow("No files selected");
    expect(choose).toHaveBeenCalledWith(pack.name);
    expect.soft(mediaStats()).toEqual([0, 0, 0]);

    stat.mockClear();
    await expect(
      call("validate_draft", { packId, revision, shortName: "sample_pack" }),
    ).resolves.toMatchObject({ valid: true });
    expect(mediaStats()).toEqual([2, 2, 2]);
  },
);

mediaTest("rejects stale validation and import requests", async () => {
  const { packId, library, call, choose } = await ready();
  const revision = (await library.getPack(packId)).pack.updatedAt;
  const read = library.getPack.bind(library);
  vi.spyOn(library, "getPack").mockImplementationOnce(async (...args) => {
    const details = await read(...args);
    await library.renamePack({ packId, name: "Desktop" });
    return details;
  });

  await expect(
    call("validate_draft", { packId, revision, shortName: "sample_pack" }),
  ).rejects.toThrow("Draft changed");
  await expect(
    call("stage_import", { packId, revision, requestId: "stale" }),
  ).rejects.toThrow("Draft changed");
  expect(choose).not.toHaveBeenCalled();
});

mediaTest(
  "prepares offline and sends only the reviewed bytes once, even after a lost response and restart",
  async () => {
    const f = await ready();
    const { packId, prepare, session, create, call, check, sticker } = f;
    f.share("media");
    expect(
      await call("read_media", { packId, stickerId: sticker.id }),
    ).toMatchObject({ data: (await fs.readFile(f.file)).toString("base64") });
    f.share();
    const id = await prepare();
    expect(await prepare()).toBe(id);
    expect(await prepare("second")).toBe(id);
    expect(f.connected).not.toHaveBeenCalled();
    await expect(session.inspect(id)).rejects.toThrow("offline");
    expect(check).not.toHaveBeenCalled();
    f.connect();
    const view = await session.inspect(id);
    expect(view).toMatchObject({
      operation: "Create",
      stickers: [{ action: "Add", emojis: tags }],
    });
    expect(create).not.toHaveBeenCalled();
    await expect(session.approve(id, "wrong")).rejects.toThrow();
    f.getRemote.mockRejectedValueOnce(Error("interrupted after creation"));
    const tries = await Promise.allSettled([
      session.approve(id, view.reviewId),
      session.approve(id, view.reviewId),
    ]);
    expect(tries.every((r) => r.status === "rejected")).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0].stickers[0]!.stickerPath).not.toBe(
      sticker.absolutePath,
    );
    expect(
      JSON.parse(
        await fs.readFile(
          path.join(f.pack.rootPath, `.review-${id}.json`),
          "utf8",
        ),
      ).plan.status,
    ).toBe("failed");
    await expect(session.approve(id, view.reviewId)).rejects.toThrow();
    session.close();
    const reopened = new ReviewSession(f.library, f.telegram, vi.fn());
    reopened.setAccess({ packId, access: "draft" });
    const retry = reopened.prepare(
      reopened.grant(packId),
      await f.library.getPack(packId),
      "sample_pack",
    );
    const resume = await reopened.inspect(retry.planId);
    expect(resume.operation).toBe("Resume");
    await reopened.approve(retry.planId, resume.reviewId);
    expect(reopened.state().plans[0]?.status).toBe("sent");
    expect(create).toHaveBeenCalledTimes(1);
  },
);

mediaTest(
  "updates a published local project at its existing link with its reviewed Telegram title",
  async () => {
    const f = await ready();
    f.connect();
    const first = await f.prepare();
    const creation = await f.session.inspect(first);
    await f.session.approve(first, creation.reviewId);

    const { pack } = await f.library.getPack(f.packId);
    expect(pack.source).toBe("local");
    expect(pack.telegram?.stickerSetId).toBe("91");
    const title = "Public title";
    const edited = await f.library.setTelegramTitle({
      packId: f.packId,
      revision: pack.updatedAt,
      title,
    });
    await expect(
      f.call("prepare_release", {
        packId: f.packId,
        revision: edited.pack.updatedAt,
        requestId: "wrong-link",
        shortName: "another_set",
      }),
    ).rejects.toThrow(/existing video set/);

    const update = await f.prepare("title-change");
    expect(
      f.session.state().plans.find((p) => p.planId === update)?.title,
    ).toBe(title);
    const view = await f.session.inspect(update);
    expect(view).toMatchObject({
      operation: "Update",
      setId: "91",
      previousTitle: "Sample",
    });
    const rename = vi
      .spyOn(f.tdlibService, "setStickerSetTitle")
      .mockImplementation(async (input) => {
        f.remote.title = input.title;
      });
    await f.session.approve(update, view.reviewId);
    expect(rename).toHaveBeenCalledExactlyOnceWith({
      shortName: "sample_pack",
      title,
    });
    expect(f.create).toHaveBeenCalledTimes(1);
    expect((await f.library.getPack(f.packId)).pack).toMatchObject({
      name: "Sample",
      telegramTitle: title,
      telegram: { stickerSetId: "91", dirty: false },
    });
  },
);

mediaTest(
  "rejects expired, declined, revoked, stale, switched-account and modified-media approvals",
  async () => {
    const {
      session,
      share,
      prepare,
      connect,
      identity,
      create,
      library,
      packId,
      sticker,
    } = await ready();
    connect();
    const id = await prepare();
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 16 * 60000);
    await expect(session.inspect(id)).rejects.toThrow();
    now.mockRestore();
    const declined = await prepare("decline");
    session.decline(declined);
    await expect(session.inspect(declined)).rejects.toThrow();
    const revoked = await prepare("revoke");
    const review = await session.inspect(revoked);
    share("none");
    share();
    await expect(session.approve(revoked, review.reviewId)).rejects.toThrow();
    const stale = await prepare("stale");
    const old = await session.inspect(stale);
    await library.renamePack({ packId, name: "Changed" });
    await expect(session.approve(stale, old.reviewId)).rejects.toThrow(
      /changed/,
    );
    const switched = await prepare("switched");
    const other = await session.inspect(switched);
    identity.mockResolvedValueOnce({
      id: 99,
      username: null,
      displayName: "Other",
    });
    await expect(session.approve(switched, other.reviewId)).rejects.toThrow();
    const changed = await prepare("changed");
    const fresh = await session.inspect(changed);
    await fs.writeFile(sticker.absolutePath, Buffer.alloc(sticker.sizeBytes));
    await expect(session.approve(changed, fresh.reviewId)).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  },
);

async function reviewedMirror() {
  const { library, generate, tdlibService, remote, connect, session, call } =
    await fixture();
  const file = generate("sample.webm", "-t", "0.2", "-c:v", "libvpx-vp9");
  remote.stickers.push({
    ...remote.stickers[0]!,
    position: 1,
    stickerId: "2",
    fileId: "remote-2",
    fileUniqueId: "2",
  });
  const { record } = await new TelegramMirrorService(library).upsertStickerSet({
    stickerSet: remote,
    thumbnailPath: null,
  });
  const packId = record.id;
  const stickerId = record.stickers[0]!.id;
  await library.writeTelegramStickerFile({
    packId,
    stickerId,
    sourceFilePath: file,
  });
  await library.deleteSticker({ packId, stickerId: record.stickers[1]!.id });
  await library.setStickerEmojis({ packId, stickerId, emojis: ["👍"] });
  const { updatedAt: revision } = await library.renamePack({
    packId,
    name: "New",
  });
  session.setAccess({ packId, access: "draft" });
  connect();
  const remove = vi
    .spyOn(tdlibService, "removeStickerFromSet")
    .mockResolvedValue();
  const emoji = vi.spyOn(tdlibService, "setStickerEmojis").mockResolvedValue();
  await call("prepare_release", { packId, revision, requestId: "mirror" });
  const id = session.state().plans[0]!.planId;
  const view = await session.inspect(id);
  return { library, packId, session, call, remote, remove, emoji, id, view };
}

mediaTest(
  "rejects a draft edited between a reviewed emoji update and a removal",
  async () => {
    const { library, packId, session, remote, remove, emoji, id, view } =
      await reviewedMirror();
    expect(view.removals).toMatchObject([{ id: "2" }]);
    emoji.mockImplementation(async (input) => {
      remote.stickers[0]!.emojiList = input.emojis;
      await library.renamePack({ packId, name: "Edited during release" });
    });
    await expect(session.approve(id, view.reviewId)).rejects.toThrow(
      "Draft changed. Review again.",
    );
    expect(emoji).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
  },
);

mediaTest(
  "shows actual mirror changes and refuses remote drift even if it matches the desired title",
  async () => {
    const { library, packId, session, call, remote, remove, emoji, id, view } =
      await reviewedMirror();
    expect(view).toMatchObject({
      operation: "Update",
      previousTitle: "Sample",
      removals: [{ position: 2, id: "2" }],
      stickers: [{ emojis: ["👍"], before: { emojis: tags } }],
    });
    remote.title = "New";
    await expect(session.approve(id, view.reviewId)).rejects.toThrow(/changed/);
    expect(remove).not.toHaveBeenCalled();
    expect(emoji).not.toHaveBeenCalled();

    // A fresh review now shows the new remote title. Apply just the remaining edits.
    const fresh = await library.getPack(packId);
    await call("prepare_release", {
      packId,
      revision: fresh.pack.updatedAt,
      requestId: "retry",
    });
    const retry = session.state().plans[1]!.planId;
    const next = await session.inspect(retry);
    expect(next.previousTitle).toBe("New");
    emoji.mockImplementation(async (input) => {
      remote.stickers[0]!.emojiList = input.emojis;
    });
    remove.mockImplementation(async () => {
      remote.stickers.pop();
    });
    await session.approve(retry, next.reviewId);
    expect(emoji).toHaveBeenCalledExactlyOnceWith({
      stickerSetId: "91",
      fileId: "remote-1",
      emojis: ["👍"],
    });
    expect(remove).toHaveBeenCalledExactlyOnceWith({
      stickerSetId: "91",
      fileId: "remote-2",
    });
    await expect(session.approve(retry, next.reviewId)).rejects.toThrow();
    expect(await library.getTelegramPacksWithPendingEdits()).toEqual([]);
  },
);

mediaTest(
  "blocks a second upload when Telegram never acknowledges the first create",
  async () => {
    const f = await ready();
    f.connect();
    const id = await f.prepare();
    const view = await f.session.inspect(id);
    f.create.mockRejectedValueOnce(Error("lost response"));
    await expect(f.session.approve(id, view.reviewId)).rejects.toThrow(
      /not confirmed/,
    );
    const opened = new ReviewSession(f.library, f.telegram, vi.fn());
    opened.setAccess({ packId: f.packId, access: "draft" });
    const fresh = opened.prepare(
      opened.grant(f.packId),
      await f.library.getPack(f.packId),
      "sample_pack",
    );
    await expect(opened.inspect(fresh.planId)).rejects.toThrow(/not confirmed/);
    expect(f.create).toHaveBeenCalledTimes(1);

    // A verified desktop recovery must also unblock future agent reviews.
    opened.close();
    vi.spyOn(f.tdlibService, "getOwnedStickerSets").mockResolvedValue([
      f.remote,
    ]);
    vi.spyOn(f.tdlibService, "downloadFile").mockResolvedValue({
      fileId: "remote-1",
      fileUniqueId: "1",
      numericFileId: 1,
      localPath: f.file,
      isDownloaded: true,
      size: 1,
      downloadedSize: 1,
    });
    await f.telegram.publishLocalPack({
      packId: f.packId,
      title: "Sample",
      shortName: "sample_pack",
    });
    const recovered = await f.library.getPack(f.packId);
    const next = await f.telegram.inspectRelease(recovered, "sample_pack");
    expect(next.view.operation).toBe("Update");
    expect(f.create).toHaveBeenCalledTimes(1);
  },
);

mediaTest(
  "revoking a queued release stops the first external write",
  async () => {
    const f = await ready();
    f.connect();
    const id = await f.prepare();
    const view = await f.session.inspect(id);
    f.check.mockImplementationOnce(async () => {
      f.share("none");
    });
    await expect(f.session.approve(id, view.reviewId)).rejects.toThrow(
      /Access changed/,
    );
    expect(f.create).not.toHaveBeenCalled();
  },
);

mediaTest(
  "rechecks only imported files and fails if a target disappeared",
  async () => {
    const { packId, library, converter, choose, file, call, sticker } =
      await ready();
    const { pack } = await library.getPack(packId);
    choose.mockResolvedValue([file, file]);
    const save = library.recordConversionResults.bind(library);
    vi.spyOn(library, "recordConversionResults").mockImplementationOnce(
      async (id, inputs) => {
        const paths = await save(id, inputs);
        await library.deleteSticker({
          packId,
          stickerId: inputs[0]!.stickerId,
        });
        return paths;
      },
    );
    const stat = vi.spyOn(fs, "stat");
    converter.setEventSink((event) => {
      if (event.type === "job_finished") stat.mockClear();
    });
    const { jobId } = z.object({ jobId: z.string() }).parse(
      await call("stage_import", {
        packId,
        revision: pack.updatedAt,
        requestId: "partial",
      }),
    );
    await vi.waitFor(
      async () => {
        expect(await call("check_job", { jobId })).toMatchObject({
          status: "failed",
        });
      },
      { timeout: 10000 },
    );
    const checked = stat.mock.calls.map(([file]) => file);
    const { stickers } = await library.getPack(packId);
    expect(stickers).toHaveLength(2);
    expect(stickers[1]).toMatchObject({ downloadState: "ready" });
    expect(checked).toContain(stickers[1]!.absolutePath);
    expect(checked).not.toContain(sticker.absolutePath);
  },
);

mediaTest(
  "imports a batch once, polls conversion, validates locally and publishes only after review",
  async () => {
    const f = await fixture();
    const { packId, call, session } = f;
    const file = f.generate("batch.webm", "-t", "0.2", "-c:v", "libvpx-vp9");
    f.share();
    f.choose.mockResolvedValue([file, file]);
    const request = { packId, revision: f.pack.updatedAt, requestId: "batch" };
    const job = z
      .object({ jobId: z.string(), stickerIds: z.array(z.string()) })
      .parse(await call("stage_import", request));
    await vi.waitFor(
      async () => {
        expect(await call("check_job", { jobId: job.jobId })).toMatchObject({
          status: "ready",
        });
      },
      { timeout: 10000 },
    );
    expect(await call("stage_import", request)).toMatchObject(job);
    const revision = z.object({ revision: z.string() });
    const initial = revision.parse(await call("inspect_project", { packId }));
    await expect(
      call("validate_draft", { ...initial, packId, shortName: "sample_pack" }),
    ).rejects.toThrow(/emoji/);
    const tagged = revision.parse(
      await call("set_emojis", {
        ...initial,
        packId,
        requestId: "tag",
        stickerIds: job.stickerIds,
        emojis: tags,
      }),
    );
    const ordered = revision.parse(
      await call("reorder_sticker", {
        ...tagged,
        packId,
        requestId: "move",
        stickerId: job.stickerIds[1],
        beforeStickerId: job.stickerIds[0],
      }),
    );
    expect(
      await call("validate_draft", {
        ...ordered,
        packId,
        shortName: "sample_pack",
      }),
    ).toMatchObject({ valid: true });
    const id = await f.prepare();
    expect(f.connected).not.toHaveBeenCalled();
    f.connect();
    f.remote.stickers.push({
      ...f.remote.stickers[0]!,
      stickerId: "2",
      position: 1,
    });
    const view = await session.inspect(id);
    expect(view.stickers[0]?.path).toContain(job.stickerIds[1]);
    expect(f.create).not.toHaveBeenCalled();
    await session.approve(id, view.reviewId);
    expect(f.create).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ shortName: "sample_pack", title: "Sample" }),
    );
    expect(session.state().plans[0]?.status).toBe("sent");
    const receipt = await fs.readFile(
      path.join(f.pack.rootPath, `.review-${id}.json`),
      "utf8",
    );
    expect(receipt).not.toContain("Private name");
    expect(receipt).not.toContain(f.root);
  },
  15000,
);

it("accepts only current untagged proposals and clears them when access changes", async () => {
  const { library, root, packId, share, call, session } = await fixture();
  const file = path.join(root, "test.png");
  await fs.writeFile(file, "test");
  const { imported } = await library.importFiles(packId, [file]);
  const id = imported[0].id;
  const pack = await library.getPack(packId);
  const suggestion = { stickerId: id, emojis: ["😃", "😄"] };
  const request = {
    packId,
    revision: pack.pack.updatedAt,
    requestId: "sample",
    suggestions: [suggestion],
  };
  await expect(call("suggest_emojis", request)).rejects.toThrow(/access/);
  share("suggest");
  await expect(
    call("set_emojis", {
      packId,
      stickerIds: [id],
      emojis: tags,
      revision: request.revision,
      requestId: "edit",
    }),
  ).rejects.toThrow(/suggestions only/);
  await expect(
    call("prepare_release", {
      packId,
      revision: request.revision,
      requestId: "publish",
    }),
  ).rejects.toThrow(/suggestions only/);
  await expect(
    call("suggest_emojis", {
      ...request,
      revision: "previous",
      requestId: "old",
    }),
  ).rejects.toThrow(/changed/);
  await expect(
    call("suggest_emojis", {
      ...request,
      suggestions: [suggestion, suggestion],
      requestId: "duplicate",
    }),
  ).rejects.toThrow(/once/);
  expect(await call("suggest_emojis", request)).toEqual({
    proposed: 1,
    revision: request.revision,
  });
  await call("suggest_emojis", request);
  expect(session.state().emojiSuggestions).toEqual([
    { packId, revision: request.revision, suggestions: [suggestion] },
  ]);
  expect(await library.getPack(packId)).toEqual(pack);
  share("none");
  expect(session.state().emojiSuggestions).toEqual([]);
  share();
  const saved = await library.setStickerEmojis({
    packId,
    stickerId: id,
    emojis: tags,
  });
  await expect(
    call("suggest_emojis", {
      ...request,
      revision: saved.pack.updatedAt,
      requestId: "tagged",
    }),
  ).rejects.toThrow(/untagged/);
});

mediaTest(
  "checks proposed sticker files or the full shared selection through completion",
  async () => {
    const { library, packId, session, call, share, generate, converter } =
      await fixture();
    const file = generate("asset.webm", "-t", "0.2", "-c:v", "libvpx-vp9");
    const { imported } = await library.importFiles(packId, [file, file, file]);
    const { pack, stickers } = await converter.convert({
      packId,
      stickerIds: imported.map((item) => item.id),
    });
    const [, target, other] = stickers;
    const revision = pack.updatedAt;
    const propose = (requestId: string, ids: string[], complete = false) =>
      call("suggest_emojis", {
        packId,
        revision,
        requestId,
        suggestions: ids.map((stickerId) => ({ stickerId, emojis: ["😃"] })),
        complete,
      });
    const stat = vi.spyOn(fs, "stat");
    const checkStats = (expected: number[]) => {
      const counts = stickers.map(
        (item) =>
          stat.mock.calls.filter(([file]) => file === item.absolutePath).length,
      );
      expect.soft(counts).toEqual(expected);
      stat.mockClear();
    };

    share("suggest");
    await call("inspect_project", { packId });
    checkStats([1, 1, 1]);
    await propose("project", [target.id]);
    checkStats([0, 1, 0]);
    await expect(propose("unknown", [target.id, "unknown"])).rejects.toThrow(
      /untagged/,
    );
    checkStats([0, 1, 0]);

    share("none");
    session.setAccess({
      packId,
      revision,
      access: "selected",
      stickerIds: [other.id, target.id],
      fillLimit: 1,
    });
    expect(await call("inspect_project", { packId })).toMatchObject({
      stickers: [
        { stickerId: target.id, order: 0 },
        { stickerId: other.id, order: 1 },
      ],
    });
    checkStats([0, 1, 1]);
    await propose("selection", [target.id]);
    checkStats([0, 1, 1]);
    await fs.appendFile(other.absolutePath, "changed");
    await expect(propose("complete", [], true)).rejects.toThrow(
      /Selection expired/,
    );
    checkStats([0, 1, 1]);
    expect(session.shared(packId)).toBe(false);
    expect(session.state().emojiSuggestions).toEqual([]);
  },
);

mediaTest(
  "returns native PNG frames only with media access and the original hash",
  async () => {
    const { packId, library, share, sticker, client } = await ready();
    const details = await library.getPack(packId);
    const preview = () =>
      client.callTool({
        name: "preview_stickers",
        arguments: {
          packId,
          revision: details.pack.updatedAt,
          stickerIds: [sticker.id],
        },
      });
    expect((await preview()).isError).toBe(true);
    share("suggest");
    expect(
      (
        await client.callTool({
          name: "read_media",
          arguments: { packId, stickerId: sticker.id },
        })
      ).isError,
    ).toBe(true);
    const result = await preview();
    const [, image] = z
      .tuple([
        z.object({
          type: z.literal("text"),
          text: z.literal(JSON.stringify({ stickerId: sticker.id })),
        }),
        z.object({
          type: z.literal("image"),
          mimeType: z.literal("image/png"),
          data: z.string(),
        }),
      ])
      .parse(result.content);
    const png = Buffer.from(image.data, "base64");
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(3 * 256);
    expect(png.readUInt32BE(20)).toBe(256);
    await fs.writeFile(sticker.absolutePath, "changed");
    expect((await preview()).isError).toBe(true);
  },
);

mediaTest(
  "checks only requested media or the whole shared selection through the final preview",
  async () => {
    const {
      library,
      packId,
      session,
      client,
      call,
      generate,
      converter,
      share,
    } = await fixture();
    const file = generate("asset.webm", "-t", "0.2", "-c:v", "libvpx-vp9");
    const { imported } = await library.importFiles(packId, [file, file, file]);
    const { pack, stickers } = await converter.convert({
      packId,
      stickerIds: imported.map((item) => item.id),
    });
    const [target, other, hidden] = stickers;
    const revision = pack.updatedAt;
    const preview = (id: string) =>
      client.callTool({
        name: "preview_stickers",
        arguments: { packId, revision, stickerIds: [id] },
      });
    const stat = vi.spyOn(fs, "stat");

    share("media");
    expect(
      await call("read_media", { packId, stickerId: target.id }),
    ).toMatchObject({
      mimeType: "video/webm",
    });
    share("suggest");
    expect((await preview(target.id)).content).toHaveLength(2);
    expect(stat).not.toHaveBeenCalledWith(other.absolutePath);

    share("none");
    session.setAccess({
      packId,
      revision,
      access: "selected",
      stickerIds: [target.id, other.id],
    });
    expect((await preview(hidden.id)).isError).toBe(true);
    expect(session.shared(packId)).toBe(true);
    const read = library.getPack.bind(library);
    vi.spyOn(library, "getPack").mockImplementationOnce(async (...args) => {
      const details = await read(...args);
      await fs.appendFile(other.absolutePath, "changed");
      return details;
    });
    const rejected = await preview(target.id);
    expect(rejected.isError).toBe(true);
    expect(rejected.content).toEqual([
      expect.objectContaining({ type: "text" }),
    ]);
    expect(session.shared(packId)).toBe(false);
    expect(stat).not.toHaveBeenCalledWith(hidden.absolutePath);
  },
);

mediaTest(
  "limits MCP metadata, previews and proposals to the granted selection and revision",
  async () => {
    const { library, packId, session, client, call, generate, converter } =
      await fixture();
    const files = ["private", "allowed", "other"].map((name) =>
      generate(name + ".webm", "-t", "0.2", "-c:v", "libvpx-vp9"),
    );
    const { imported } = await library.importFiles(packId, files);
    await converter.convert({ packId, stickerIds: imported.map((s) => s.id) });
    const [privateId, id, otherId] = imported.map((s) => s.id);
    const { pack } = await library.setStickerEmojis({
      packId,
      stickerId: privateId,
      emojis: ["😺"],
    });
    const revision = pack.updatedAt;
    const grant = {
      packId,
      access: "selected" as const,
      revision,
      stickerIds: [id],
    };
    session.setAccess(grant);
    expect(await call("list_projects")).toMatchObject([{ packId, revision }]);
    const preview = (...stickerIds: string[]) =>
      client.callTool({
        name: "preview_stickers",
        arguments: { packId, revision, stickerIds },
      });
    expect(await call("inspect_project", { packId })).toMatchObject({
      coverId: null,
      stickers: [{ stickerId: id, order: 0, emojis: [], state: "ready" }],
    });
    expect((await preview(id)).content).toMatchObject([
      { type: "text" },
      { type: "image", mimeType: "image/png" },
    ]);
    for (const ids of [[privateId], [otherId], [id, otherId]]) {
      const response = await preview(...ids);
      expect(response.isError).toBe(true);
      expect(response.content).toEqual([
        expect.objectContaining({ type: "text" }),
      ]);
    }
    await expect(call("read_media", { packId, stickerId: id })).rejects.toThrow(
      /permission/,
    );
    await expect(call("validate_draft", { packId, revision })).rejects.toThrow(
      /only/,
    );
    await expect(
      call("set_emojis", {
        packId,
        revision,
        requestId: "edit",
        stickerIds: [id],
        emojis: tags,
      }),
    ).rejects.toThrow(/only/);
    const request = {
      packId,
      revision,
      requestId: "propose",
      suggestions: [{ stickerId: id, emojis: ["🤩"] }],
    };
    await expect(
      call("suggest_emojis", {
        ...request,
        requestId: "mixed",
        suggestions: [
          ...request.suggestions,
          { stickerId: otherId, emojis: ["😊"] },
        ],
      }),
    ).rejects.toThrow(/untagged/);
    expect(session.state().emojiSuggestions).toEqual([]);
    expect(await call("suggest_emojis", request)).toEqual({
      proposed: 1,
      revision,
    });
    expect(
      (await library.getPack(packId)).stickers.find((s) => s.id === id)
        ?.emojiList,
    ).toEqual([]);
    session.revokeSelections();
    expect(session.state().emojiSuggestions).toEqual([]);
    expect((await preview(id)).isError).toBe(true);
    session.setAccess(grant);
    await library.setStickerEmojis({ packId, stickerId: id, emojis: ["😉"] });
    expect((await preview(id)).isError).toBe(true);
    expect(session.shared(packId)).toBe(false);
    session.setAccess(grant);
    expect(await call("list_projects")).toEqual([]);
    expect(session.shared(packId)).toBe(false);
    await expect(call("inspect_project", { packId })).rejects.toThrow(/access/);
  },
);

mediaTest(
  "applies only final selected batches within the desktop-approved limit and revision",
  async () => {
    const { library, packId, session, call, generate, converter } =
      await fixture();
    const files = ["first", "second", "third"].map((name) =>
      generate(name + ".webm", "-t", "0.2", "-c:v", "libvpx-vp9"),
    );
    const { imported } = await library.importFiles(packId, files);
    const stickerIds = imported.map((s) => s.id);
    await converter.convert({ packId, stickerIds });
    const revision = (await library.getPack(packId)).pack.updatedAt;
    const selection = {
      packId,
      revision,
      stickerIds,
      access: "selected" as const,
    };
    const suggestions = stickerIds.map((stickerId) => ({
      stickerId,
      emojis: ["😺", "😺", "🐾"],
    }));
    const propose = (
      requestId: string,
      from: number,
      to: number,
      complete = false,
    ) =>
      call("suggest_emojis", {
        packId,
        revision,
        requestId,
        suggestions: suggestions.slice(from, to),
        complete,
      });

    session.setAccess(selection);
    await propose("review", 0, 3, true);
    await expect(session.applySelection(packId, revision)).rejects.toThrow(
      /completed/,
    );
    session.revokeSelections();
    session.setAccess({ ...selection, fillLimit: 1 });
    await propose("all", 0, 3);
    expect(session.state().emojiSuggestions?.[0].complete).toBe(true);
    session.revokeSelections();
    await expect(session.applySelection(packId, revision)).rejects.toThrow(
      /access/,
    );

    session.setAccess({ ...selection, fillLimit: 2 });
    await propose("first", 0, 1);
    await expect(session.applySelection(packId, revision)).rejects.toThrow(
      /completed/,
    );
    await propose("last", 1, 2, true);
    await expect(propose("late", 2, 3)).rejects.toThrow(/complete/);
    await expect(session.applySelection(packId, "stale")).rejects.toThrow(
      /completed/,
    );
    expect(
      (await library.getPack(packId)).stickers.every(
        (s) => !s.emojiList.length,
      ),
    ).toBe(true);
    const result = await session.applySelection(packId, revision);
    expect(result.assignments).toEqual(
      stickerIds
        .slice(0, 2)
        .map((stickerId) => ({ stickerId, emojis: ["😺", "🐾"] })),
    );
    expect(session.shared(packId)).toBe(false);
    expect(
      (await library.getPack(packId)).stickers.map((s) => s.emojiList),
    ).toEqual([["😺", "🐾"], ["😺", "🐾"], []]);
    const next = (await library.undoEmojiFill(result)).pack.updatedAt;
    session.setAccess({ ...selection, revision: next, fillLimit: 1 });
    await call("suggest_emojis", {
      packId,
      revision: next,
      requestId: "skip",
      suggestions: [],
      complete: true,
    });
    expect((await session.applySelection(packId, next)).assignments).toEqual(
      [],
    );
    session.setAccess({ ...selection, revision: next, fillLimit: 1 });
    await call("suggest_emojis", {
      packId,
      revision: next,
      requestId: "pending",
      suggestions,
    });
    await library.setStickerEmojis({
      packId,
      stickerId: stickerIds[0],
      emojis: ["🥰"],
    });
    await expect(session.applySelection(packId, next)).rejects.toThrow(
      /changed/,
    );
    expect(
      (await library.getPack(packId)).stickers.map((s) => s.emojiList),
    ).toEqual([["🥰"], [], []]);
  },
);
