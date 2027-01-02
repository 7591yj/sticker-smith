import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  listStickersSchema,
  renamePackSchema,
  reorderSingleStickerSchema,
  setManyStickerEmojisSchema,
  stickerIdSchema,
  suggestionSchema,
  telegramShortNameSchema,
  telegramRequiredEmojiListSchema,
} from "@sticker-smith/shared";
import { draftCommands } from "../draftCommands";
import type { ConverterService } from "../services/converter/service";
import {
  getPackStickers,
  validateTelegramPackStickers,
} from "../services/telegram/pack/updateStickers";
import { previewStrip, validatedMedia } from "../services/emojiPreviews";
import { type ReviewSession, ToolError } from "./session";

const project = listStickersSchema.strict();
const version = { revision: z.string().min(1) };
const mutation = { ...version, requestId: z.string().min(1).max(128) };
const release = project.extend({
  ...version,
  shortName: telegramShortNameSchema.optional(),
});
type Grant = ReturnType<ReviewSession["grant"]>;
type Job = {
  grant: Grant;
  status: "converting" | "ready" | "failed";
  stickerIds: string[];
};

async function result(action: () => Promise<unknown>) {
  try {
    return {
      content: [
        { type: "text" as const, text: JSON.stringify(await action()) },
      ],
    };
  } catch (error) {
    return failure(error);
  }
}

function failure(error: unknown) {
  // Error text from the filesystem, converter or TDLib must never cross stdio.
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text:
          error instanceof ToolError
            ? error.message
            : "Request failed. Check the draft in Sticker Smith.",
      },
    ],
  };
}

export function createDraftServer(
  session: ReviewSession,
  converter: Pick<ConverterService, "convert">,
  chooseFiles: (name: string) => Promise<string[]>,
) {
  const server = new McpServer({ name: "sticker-smith", version: "1.0.0" });
  const { library } = session;
  const commands = draftCommands(library);
  let choosingFiles = false;
  const jobs = new Map<string, Job>();
  const requests = new Map<
    string,
    { grant: Grant; key: string; response: Promise<unknown> }
  >();

  function guard(grant: Grant, expected: string) {
    return (revision: string) => {
      session.check(grant);
      if (revision !== expected)
        throw new ToolError(
          "Draft changed. Inspect again and use a new requestId.",
        );
    };
  }

  function once(
    name: string,
    input: { packId: string; revision: string; requestId: string },
    action: (grant: Grant, check: ReturnType<typeof guard>) => Promise<unknown>,
  ) {
    return result(async () => {
      const grant = session.grant(input.packId);
      if (
        (grant.access === "suggest" || grant.access === "selected") &&
        name !== "suggest_emojis"
      )
        throw new ToolError("This project allows emoji suggestions only.");
      const key = JSON.stringify([name, input]);
      const cached = requests.get(input.requestId);
      if (cached && (cached.grant !== grant || cached.key !== key))
        throw new ToolError("requestId already used. Choose a new one.");
      if (!cached) {
        if (requests.size >= 2000)
          throw new ToolError("Session request limit reached.");
        requests.set(input.requestId, {
          grant,
          key,
          response: action(grant, guard(grant, input.revision)),
        });
      }
      const response = await requests.get(input.requestId)!.response;
      session.check(grant);
      return response;
    });
  }

  server.registerTool(
    "list_projects",
    {
      description: "List projects shared for this session in the desktop app.",
      inputSchema: z.object({}).strict(),
    },
    () =>
      result(async () => {
        if (!session.hasGrants()) return [];
        return (await library.listPacks())
          .filter((p) => session.shared(p.id, p.updatedAt))
          .map((p) => ({
            packId: p.id,
            name: p.name,
            source: p.source,
            revision: p.updatedAt,
          }));
      }),
  );

  server.registerTool(
    "inspect_project",
    {
      description: "Read draft metadata and the revision required for edits.",
      inputSchema: project,
    },
    ({ packId }) =>
      result(async () => {
        const grant = session.grant(packId);
        const details = await library.getPack(
          packId,
          grant.access === "selected" ? new Set(grant.stickerIds) : undefined,
        );
        const { pack } = details;
        const stickers = session.visibleStickers(grant, details);
        return {
          name: pack.name,
          source: pack.source,
          shortName:
            grant.access === "selected" ? undefined : pack.telegramShortName,
          revision: pack.updatedAt,
          coverId: grant.access === "selected" ? null : pack.iconStickerId,
          stickers: stickers.map((s, index) => ({
            stickerId: s.id,
            order: grant.access === "selected" ? index : s.order,
            emojis: s.emojiList,
            state: s.downloadState ?? "ready",
          })),
        };
      }),
  );

  async function media(
    grant: Grant,
    stickerId: string,
    preview?: { revision: string },
  ) {
    session.check(grant);
    if (
      grant.access !== "media" &&
      !(preview && (grant.access === "suggest" || grant.access === "selected"))
    )
      throw new ToolError("Media permission required in Sticker Smith.");
    const details = await library.getPack(
      grant.packId,
      new Set(grant.access === "selected" ? grant.stickerIds : [stickerId]),
    );
    const visible = session.visibleStickers(grant, details);
    if (preview) guard(grant, preview.revision)(details.pack.updatedAt);
    const item = visible.find((s) => s.id === stickerId);
    const result = await validatedMedia(details, item);
    session.check(grant);
    return result;
  }

  server.registerTool(
    "read_media",
    {
      description:
        "Read one converted WebM as base64 only with separate desktop media permission.",
      inputSchema: project.extend({ stickerId: stickerIdSchema }),
    },
    ({ packId, stickerId }) =>
      result(async () => {
        const grant = session.grant(packId);
        const { output } = await media(grant, stickerId);
        session.check(grant);
        return {
          mimeType: "video/webm",
          data: output.buffer.toString("base64"),
        };
      }),
  );

  server.registerTool(
    "preview_stickers",
    {
      description:
        "View PNG previews for emoji categorization. Each ID precedes its image with up to three frames in time order. Requires suggestion or media permission. Use suggest_emojis to propose choices.",
      inputSchema: project.extend({
        ...version,
        stickerIds: z.array(stickerIdSchema).min(1).max(6),
      }),
    },
    async ({ packId, revision, stickerIds }) => {
      try {
        const grant = session.grant(packId);
        const content = [];
        for (const stickerId of stickerIds) {
          const { output, backend } = await media(grant, stickerId, {
            revision,
          });
          content.push({
            type: "text" as const,
            text: JSON.stringify({ stickerId }),
          });
          content.push(await previewStrip(output, backend));
          session.check(grant);
        }
        if (grant.access === "selected")
          session.visibleStickers(
            grant,
            await library.getPack(packId, new Set(grant.stickerIds)),
          );
        return { content };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "suggest_emojis",
    {
      description:
        "Suggest up to three ranked emoji per untagged sticker. Skip uncertain matches. Set complete to true only on the final batch, which may be empty for a selection. Sticker Smith may apply the results if the creator opted in.",
      inputSchema: project.extend({
        ...mutation,
        suggestions: z.array(suggestionSchema).max(100),
        complete: z.boolean().optional(),
      }),
    },
    (input) =>
      once("suggest_emojis", input, async (grant, check) => {
        const { packId, revision, suggestions } = input;
        if (
          !suggestions.length &&
          !(grant.access === "selected" && grant.fillLimit && input.complete)
        )
          throw new ToolError("Provide at least one suggestion.");
        const details = await library.getPack(
          packId,
          new Set(
            grant.access === "selected"
              ? grant.stickerIds
              : suggestions.map((item) => item.stickerId),
          ),
        );
        const visible = session.visibleStickers(grant, details);
        check(details.pack.updatedAt);
        const empty = new Set(
          visible.filter((s) => !s.emojiList.length).map((s) => s.id),
        );
        for (const item of suggestions) {
          if (!empty.delete(item.stickerId))
            throw new ToolError("Use each untagged sticker ID at most once.");
        }
        session.propose(grant, {
          packId,
          revision,
          suggestions,
          complete: input.complete,
        });
        return { proposed: suggestions.length, revision };
      }),
  );

  server.registerTool(
    "stage_import",
    {
      description:
        "Ask the creator to select files in Sticker Smith. Start conversion and return a jobId. Reuse requestId for retries.",
      inputSchema: project.extend(mutation),
    },
    (input) =>
      once("stage_import", input, async (grant, check) => {
        const { packId } = input;
        const { pack } = await library.getPack(packId, new Set());
        check(pack.updatedAt);
        if (choosingFiles)
          throw new ToolError("Another import is awaiting file selection.");
        choosingFiles = true;
        const filePaths = await chooseFiles(pack.name).finally(() => {
          choosingFiles = false;
        });
        if (!filePaths.length) throw new ToolError("No files selected.");
        const { imported, skipped } = await commands.importFiles(
          { packId, filePaths },
          check,
        );
        if (!imported.length)
          throw new ToolError("No supported files selected.");
        const stickerIds = imported.map((item) => item.id);
        const jobId = randomUUID();
        const job: Job = { grant, status: "converting", stickerIds };
        jobs.set(jobId, job);
        session.draftChanged(packId);
        void converter
          .convert({ packId, stickerIds }, { returnSelectedOnly: true })
          .then((details) => {
            job.status = stickerIds.every((id) =>
              details.stickers.some(
                (s) => s.id === id && s.downloadState === "ready",
              ),
            )
              ? "ready"
              : "failed";
          })
          .catch(() => {
            job.status = "failed";
          })
          .finally(() => session.notify(packId));
        return { jobId, stickerIds, skipped: skipped.length };
      }),
  );

  server.registerTool(
    "check_job",
    {
      description:
        "Check an import. Inspect the project again after completion.",
      inputSchema: z.object({ jobId: z.string().uuid() }).strict(),
    },
    ({ jobId }) =>
      result(async () => {
        const job = jobs.get(jobId);
        if (!job) throw new ToolError("Unknown job.");
        session.check(job.grant);
        return { status: job.status, stickerIds: job.stickerIds };
      }),
  );

  const edited = (packId: string, revision: string) => {
    session.draftChanged(packId);
    return { revision };
  };
  server.registerTool(
    "rename_draft",
    {
      description: "Change the local draft title.",
      inputSchema: renamePackSchema
        .extend({ ...mutation, name: z.string().trim().min(1).max(64) })
        .strict(),
    },
    (input) =>
      once("rename_draft", input, async (_, check) =>
        edited(input.packId, (await commands.rename(input, check)).updatedAt),
      ),
  );
  server.registerTool(
    "set_emojis",
    {
      description:
        "Directly replace saved tags on draft stickers. Use suggest_emojis for creator review instead.",
      inputSchema: setManyStickerEmojisSchema.extend(mutation).strict(),
    },
    (input) =>
      once("set_emojis", input, async (_, check) =>
        edited(
          input.packId,
          (await commands.setEmojis(input, check)).pack.updatedAt,
        ),
      ),
  );
  server.registerTool(
    "reorder_sticker",
    {
      description:
        "Move before another sticker or use null to move to the end.",
      inputSchema: reorderSingleStickerSchema.extend(mutation).strict(),
    },
    (input) =>
      once("reorder_sticker", input, async (_, check) =>
        edited(
          input.packId,
          (
            await commands.reorder(
              {
                packId: input.packId,
                stickerId: input.stickerId,
                beforeStickerId: input.beforeStickerId,
              },
              check,
            )
          ).pack.updatedAt,
        ),
      ),
  );

  async function validate(input: z.infer<typeof release>, grant: Grant) {
    if (grant.access === "selected")
      throw new ToolError(
        "This project allows selected emoji suggestions only.",
      );
    const check = guard(grant, input.revision);
    const details = await library.getPack(input.packId);
    const { pack } = details;
    check(pack.updatedAt);
    const target = telegramShortNameSchema.safeParse(
      input.shortName ?? pack.telegramShortName,
    );
    if (!target.success)
      throw new ToolError("Provide a valid Telegram shortName.");
    if (
      pack.telegram &&
      (pack.telegram?.format !== "video" ||
        target.data !== pack.telegram.shortName)
    )
      throw new ToolError("Use the existing video set destination.");
    const missing = getPackStickers(details).filter(
      (s) => !telegramRequiredEmojiListSchema.safeParse(s.emojiList).success,
    );
    if (missing.length)
      throw new ToolError(
        "Check emoji for sticker IDs " + missing.map((s) => s.id).join(", "),
      );
    try {
      await validateTelegramPackStickers(
        details,
        pack.telegramTitle ?? pack.name,
      );
    } catch {
      throw new ToolError(
        "Check title, sticker count, cover and media in Sticker Smith.",
      );
    }
    check((await library.getPack(input.packId, new Set())).pack.updatedAt);
    return { details, shortName: target.data };
  }
  server.registerTool(
    "validate_draft",
    {
      description:
        "Check local Telegram requirements offline. Supply shortName for a new set.",
      inputSchema: release,
    },
    (input) =>
      result(async () => {
        const { shortName } = await validate(
          input,
          session.grant(input.packId),
        );
        return { valid: true, shortName };
      }),
  );
  server.registerTool(
    "prepare_release",
    {
      description:
        "Request desktop review of a validated draft. Never uploads. Use a new requestId for a new review.",
      inputSchema: release.extend(mutation),
    },
    (input) =>
      once("prepare_release", input, async (grant) => {
        const { details, shortName } = await validate(input, grant);
        return session.prepare(grant, details, shortName);
      }),
  );
  return server;
}
