import { app } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  emojiSchema,
  predictionSchema,
  type PersonalizeInput,
  type StickerPackDetails,
} from "@sticker-smith/shared";
import { isWithinDirectory, pathExists } from "../utils/fsUtils";
import {
  findWorkspaceRoot,
  resolveBackendCommand,
} from "./converter/backendResolver";
import type { LibraryService } from "./library/service";

const execute = promisify(execFile);

// Only read converted media belonging to the requested pack. Check saved tags
// again here so removed stickers and stale corrections cannot train the model.
export async function prepareReview(
  details: StickerPackDetails,
  input: PersonalizeInput,
) {
  const root = await fs.realpath(details.pack.rootPath);
  const targets = new Set(input.targetIds);
  const saved = new Map(input.examples.map((e) => [e.stickerId, e.emojis]));
  const examples = [];
  const pending = [];
  for (const item of details.stickers) {
    if (item.downloadState && item.downloadState !== "ready") continue;
    const emojis = saved.get(item.id);
    const train =
      emojis &&
      emojis.length === item.emojiList.length &&
      emojis.every((emoji, i) => item.emojiList[i] === emoji);
    if (!train && (item.emojiList.length || !targets.has(item.id))) continue;
    const file = await fs.realpath(item.absolutePath).catch(() => null);
    if (!file || !isWithinDirectory(file, path.join(root, "webm"))) continue;
    if (train) examples.push({ path: file, emojis });
    else pending.push({ path: file, stickerId: item.id });
  }
  return { examples, targets: pending };
}

export function parsePredictions(text: string) {
  // Some classifier labels omit the emoji presentation selector.
  return predictionSchema.parse(
    JSON.parse(text, (key, value: unknown) => {
      if (key !== "emojis" || !Array.isArray(value)) return value;
      return value.flatMap((raw: unknown) => {
        if (typeof raw !== "string") return [];
        const emoji =
          emojiSchema.safeParse(raw).data ??
          emojiSchema.safeParse(raw + "\ufe0f").data;
        return emoji ? [emoji] : [];
      });
    }),
  );
}

export async function predictLocal(
  library: Pick<LibraryService, "getPack">,
  input: PersonalizeInput,
  signal: AbortSignal,
) {
  const root = app.isPackaged
    ? app.getPath("userData")
    : await findWorkspaceRoot();
  if (!root) return null;
  const model =
    process.env.STICKER_SMITH_EMOJI_MODEL ??
    path.join(
      root,
      app.isPackaged ? "emoji-model" : ".cache/emoji-model",
      "telegram.pt",
    );
  if (!(await pathExists(model))) return null;
  const python =
    process.env.STICKER_SMITH_EMOJI_PYTHON ??
    path.join(
      root,
      ".venv",
      process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
    );
  const script = app.isPackaged
    ? path.join(process.resourcesPath, "personalize.py")
    : path.join(root, "apps/desktop/scripts/personalize.py");
  const stickerIds = new Set(input.targetIds);
  for (const { stickerId } of input.examples) stickerIds.add(stickerId);
  const request = await prepareReview(
    await library.getPack(input.packId, stickerIds),
    input,
  );
  if (!request.targets.length) return null;
  const { env } = await resolveBackendCommand();
  signal.throwIfAborted();
  const job = execute(
    python,
    ["-I", script, model, env.STICKER_SMITH_FFMPEG || "ffmpeg"],
    {
      timeout: 120_000,
      signal,
      windowsHide: true,
    },
  );
  job.child.stdin?.on("error", () => {}).end(JSON.stringify(request));
  return parsePredictions((await job).stdout);
}

// The desktop has one active review. Closing it or changing preferences
// terminates the helper and frees all learned weights.
export function createPersonalizer(library: Pick<LibraryService, "getPack">) {
  let active: AbortController | undefined;
  return async (input: PersonalizeInput | null) => {
    active?.abort();
    if (!input) return null;
    const job = new AbortController();
    active = job;
    try {
      return await predictLocal(library, input, job.signal);
    } catch {
      if (job.signal.aborted) return null;
      throw Error("Local vision unavailable.");
    } finally {
      if (active === job) active = undefined;
    }
  };
}
