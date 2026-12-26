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
  { size: 120, from: 0, to: 119, width: 1 },
  { size: 8, from: 2, to: 6, width: 1 },
  { size: 120, from: 0, to: 118, width: 2 },
  { size: 12, from: 2, to: 8, width: 3 },
])(
  "moves $width stickers from $from to $to with one checkpoint each",
  async ({ size, from, to, width }) => {
    const ids = Array.from({ length: size }, (_, i) => i);
    const desired = ids.slice();
    desired.splice(to, 0, ...desired.splice(from, width));
    const { run, remote, beforeWrite, write, checkpoint, snapshots } =
      fixture(desired);
    const live = ids.slice();
    write.mockImplementation(async ({ fileId, position }) => {
      const index = live.findIndex((id) => fileId === `file-${id}`);
      expect(index).toBe(from);
      expect(beforeWrite).toHaveBeenCalledTimes(write.mock.calls.length);
      expect(checkpoint).toHaveBeenCalledTimes(write.mock.calls.length - 1);
      live.splice(position, 0, ...live.splice(index, 1));
    });
    await run();
    expect(write).toHaveBeenCalledTimes(width);
    expect(checkpoint).toHaveBeenCalledTimes(width);
    expect(snapshots.at(-1)).toEqual(ids);
    expect(live).toEqual(desired);
    expect(remote.stickers.map((s) => s.stickerId)).toEqual(ids.map(String));
  },
);

it.each([
  { size: 120, selected: [0, 2], to: 118 },
  { size: 7, selected: [0, 2], to: 4 },
  { size: 12, selected: [1, 4, 6], to: 7 },
])(
  "moves only the selected stickers $selected to position $to",
  async ({ size, selected, to }) => {
    const ids = Array.from({ length: size }, (_, i) => i);
    const desired = ids.filter((id) => !selected.includes(id));
    desired.splice(to, 0, ...selected);
    const { run, write, beforeWrite, checkpoint, snapshots } = fixture(desired);
    const live = ids.slice();
    const expected: number[][] = [];
    for (const id of selected) {
      live.splice(
        to + selected.length - 1,
        0,
        ...live.splice(live.indexOf(id), 1),
      );
      expected.push(desired.map((sticker) => live.indexOf(sticker)));
    }
    await run();
    expect(write.mock.calls).toEqual(
      selected.map((id) => [
        { fileId: `file-${id}`, position: to + selected.length - 1 },
      ]),
    );
    expect(beforeWrite).toHaveBeenCalledTimes(selected.length);
    expect(checkpoint).toHaveBeenCalledTimes(selected.length);
    expect(snapshots).toEqual(expected);
  },
);

it("resumes a sparse selection from the live order after a failed write", async () => {
  const { run, write, remote, snapshots } = fixture([1, 3, 4, 5, 0, 2, 6]);
  write
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(Error("offline"));
  await expect(run()).rejects.toThrow("offline");
  expect(snapshots).toEqual([[0, 2, 3, 4, 5, 1, 6]]);
  remote.stickers.splice(5, 0, ...remote.stickers.splice(0, 1));
  await run();
  expect(write.mock.calls).toEqual([
    [{ fileId: "file-0", position: 5 }],
    [{ fileId: "file-2", position: 5 }],
    [{ fileId: "file-2", position: 5 }],
  ]);
  expect(snapshots[1]).toEqual([0, 1, 2, 3, 4, 5, 6]);
});

it("keeps forward moves when the selected stickers also change order", async () => {
  const { run, write, positions } = fixture([1, 3, 5, 6, 0, 4, 2]);
  await run();
  expect(write).toHaveBeenNthCalledWith(1, { fileId: "file-1", position: 0 });
  expect(positions()).toEqual([0, 1, 2, 3, 4, 5, 6]);
});

it("resumes a group drag after the second write fails", async () => {
  const { run, remote, beforeWrite, write, snapshots } = fixture([
    2, 3, 4, 0, 1,
  ]);
  write
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(Error("offline"));
  await expect(run()).rejects.toThrow("offline");
  expect(snapshots).toEqual([[1, 2, 3, 4, 0]]);
  remote.stickers.push(...remote.stickers.splice(0, 1));
  await run();
  expect(beforeWrite).toHaveBeenCalledTimes(3);
  expect(write.mock.calls).toEqual([
    [{ fileId: "file-0", position: 4 }],
    [{ fileId: "file-1", position: 4 }],
    [{ fileId: "file-1", position: 4 }],
  ]);
  expect(snapshots[1]).toEqual([0, 1, 2, 3, 4]);
});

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
