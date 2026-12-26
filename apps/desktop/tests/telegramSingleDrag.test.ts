import { expect, it, vi } from "vitest";
import { reorderRemoteStickers } from "../src/main/services/telegram/pack/updateRemoteOrder";
import { mapStickerSet } from "../src/main/services/telegram/tdlib/stickerMapping";
import type { TelegramTdlibService } from "../src/main/services/telegram/tdlib/service";

function fixture(desired: number[]) {
  const remote = mapStickerSet({
    stickers: desired.map((_, id) => ({
      id: String(id),
      sticker: { remote: { id: `file-${id}` } },
    })),
  });
  const items = desired.map((id) => ({
    telegram: { ...remote.stickers[id], baselineStickerHash: null },
  }));
  const positions = () => items.map((item) => item.telegram.position);
  const beforeWrite = vi.fn(async () => {});
  const write = vi
    .fn<TelegramTdlibService["setStickerPositionInSet"]>()
    .mockResolvedValue(undefined);
  const snapshots: number[][] = [];
  const checkpoint = vi.fn(async () => {
    snapshots.push(positions());
  });
  const run = () =>
    reorderRemoteStickers(
      {
        auth: { tdlibService: { setStickerPositionInSet: write } },
        review: { beforeWrite },
      },
      remote,
      items,
      checkpoint,
    );
  return {
    run,
    remote,
    items,
    beforeWrite,
    write,
    checkpoint,
    snapshots,
    positions,
  };
}

it.each([
  { size: 120, from: 0, to: 119 },
  { size: 8, from: 2, to: 6 },
])(
  "moves $from to $to in one reviewed, checkpointed write",
  async ({ size, from, to }) => {
    const ids = Array.from({ length: size }, (_, i) => i);
    const desired = ids.slice();
    desired.splice(to, 0, ...desired.splice(from, 1));
    const { run, remote, beforeWrite, write, checkpoint, snapshots } =
      fixture(desired);
    await run();
    expect(beforeWrite).toHaveBeenCalledTimes(1);
    expect(beforeWrite).toHaveBeenCalledBefore(write);
    expect(write).toHaveBeenCalledExactlyOnceWith({
      fileId: `file-${from}`,
      position: to,
    });
    expect(write).toHaveBeenCalledBefore(checkpoint);
    expect(snapshots).toEqual([ids]);
    expect(remote.stickers.map((s) => s.stickerId)).toEqual(ids.map(String));
  },
);

it("keeps forward moves and intermediate checkpoints for a second edit", async () => {
  const { run, write, beforeWrite, snapshots } = fixture([1, 2, 0, 4, 3]);
  await run();
  expect(beforeWrite).toHaveBeenCalledTimes(3);
  expect(write.mock.calls).toEqual([
    [{ fileId: "file-1", position: 0 }],
    [{ fileId: "file-2", position: 1 }],
    [{ fileId: "file-4", position: 3 }],
  ]);
  expect(snapshots).toEqual([
    [0, 2, 1, 4, 3],
    [0, 1, 2, 4, 3],
    [0, 1, 2, 3, 4],
  ]);
});

it("keeps the original adjacent swap direction", async () => {
  const { run, write } = fixture([0, 2, 1]);
  await run();
  expect(write).toHaveBeenCalledExactlyOnceWith({
    fileId: "file-2",
    position: 1,
  });
});

it("stops on a missing file identity before moving a different sticker", async () => {
  const { run, remote, write, checkpoint } = fixture([1, 2, 0]);
  remote.stickers[1].fileId = null;
  await expect(run()).rejects.toThrow(/Missing Telegram sticker identity/);
  expect(write).not.toHaveBeenCalled();
  expect(checkpoint).not.toHaveBeenCalled();
});

it("keeps the forward path when the remote set has an extra sticker", async () => {
  const { run, items, write } = fixture([1, 2, 0, 3]);
  items.pop();
  await run();
  expect(write.mock.calls).toEqual([
    [{ fileId: "file-1", position: 0 }],
    [{ fileId: "file-2", position: 1 }],
  ]);
});

it.each(["stickerId", "fileId"] as const)(
  "avoids the shortcut when a remote %s is duplicated",
  async (key) => {
    const { run, remote, items, write } = fixture([1, 2, 0, 3]);
    const duplicate = key === "fileId" ? "file-1" : "1";
    remote.stickers[3][key] = duplicate;
    items[3].telegram[key] = duplicate;
    await run();
    expect(write).toHaveBeenNthCalledWith(1, { fileId: "file-1", position: 0 });
  },
);

it("aborts before writing or checkpointing when review fails", async () => {
  const { run, beforeWrite, write, checkpoint, positions } = fixture([1, 2, 0]);
  beforeWrite.mockRejectedValueOnce(Error("review expired"));
  await expect(run()).rejects.toThrow("review expired");
  expect(write).not.toHaveBeenCalled();
  expect(checkpoint).not.toHaveBeenCalled();
  expect(positions()).toEqual([1, 2, 0]);
});

it("retries a failed move without checkpointing unconfirmed positions", async () => {
  const { run, beforeWrite, write, positions, snapshots } = fixture([1, 2, 0]);
  write.mockRejectedValueOnce(Error("offline"));
  await expect(run()).rejects.toThrow("offline");
  expect(positions()).toEqual([1, 2, 0]);
  expect(snapshots).toEqual([]);
  await run();
  expect(beforeWrite).toHaveBeenCalledTimes(2);
  expect(write.mock.calls).toEqual([
    [{ fileId: "file-0", position: 2 }],
    [{ fileId: "file-0", position: 2 }],
  ]);
  expect(snapshots).toEqual([[0, 1, 2]]);
});

it("propagates checkpoint failure and skips a move already confirmed on retry", async () => {
  const { run, remote, write, checkpoint, positions } = fixture([1, 2, 0]);
  checkpoint.mockRejectedValueOnce(Error("disk full"));
  await expect(run()).rejects.toThrow("disk full");
  expect(positions()).toEqual([0, 1, 2]);
  remote.stickers.push(...remote.stickers.splice(0, 1));
  await run();
  expect(write).toHaveBeenCalledTimes(1);
  expect(checkpoint).toHaveBeenCalledTimes(1);
});
