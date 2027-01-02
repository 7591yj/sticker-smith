import { rankedEmoji } from "../../emojiSuggestions";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { ReviewState, StickerPackDetails } from "@sticker-smith/shared";
import type { LibraryService } from "../services/library/service";
import type { TelegramService } from "../services/telegram/service";
import {
  fingerprint,
  type InspectedRelease,
} from "../services/telegram/pack/review";

type Batch = NonNullable<ReviewState["emojiSuggestions"]>[number];
type Grant = ReviewState["grants"][number];
type Plan = ReviewState["plans"][number];
type Pending = {
  plan: Plan;
  grant: Grant;
  draft: string;
  review?: InspectedRelease;
};

export class ToolError extends Error {}

export class ReviewSession {
  private batches = new Map<string, Batch>();
  private grants = new Map<string, Grant>();
  private plans = new Map<string, Pending>();
  private closed = false;

  constructor(
    readonly library: LibraryService,
    private telegram: Pick<
      TelegramService,
      "inspectRelease" | "sendReviewedRelease"
    >,
    readonly notify: (packId?: string) => void,
  ) {}

  hasGrants() {
    return this.grants.size > 0;
  }

  state() {
    const plans = Array.from(this.plans.values(), ({ plan }) => {
      if (plan.status === "pending" && Date.now() >= plan.expiresAt)
        plan.status = "expired";
      return { ...plan };
    });
    return {
      grants: Array.from(this.grants.values()),
      plans,
      emojiSuggestions: [...this.batches.values()],
    };
  }

  close() {
    this.closed = true;
    this.revokeAll();
  }

  revokeSelections() {
    for (const grant of this.grants.values()) {
      if (grant.access === "selected")
        this.setAccess({ packId: grant.packId, access: "none" });
    }
  }

  revokeAll() {
    for (const packId of this.grants.keys())
      this.setAccess({ packId, access: "none" });
  }

  setAccess(input: Grant) {
    const { packId, access } = input;
    const previous = this.grants.get(packId);
    if (access === "selected" && previous)
      throw new ToolError(
        "Stop the existing share before sharing a selection.",
      );
    if (access === "none") this.grants.delete(packId);
    else if (!this.closed) this.grants.set(packId, { ...input });
    this.batches.delete(packId);
    if (access !== "selected" && previous?.access !== "selected")
      this.expirePendingPlans(packId);
    this.notify();
  }

  // One selection applies to one revision. Apply the same boundary to every
  // MCP read and proposal, including metadata and mixed-ID batches.
  visibleStickers(grant: Grant, details: StickerPackDetails) {
    this.check(grant);
    if (grant.access !== "selected") return details.stickers;
    const ids = new Set(grant.stickerIds);
    const visible = details.stickers.filter((s) => ids.has(s.id));
    if (
      grant.revision !== details.pack.updatedAt ||
      visible.length !== ids.size ||
      visible.some(
        (s) =>
          s.emojiList.length ||
          !s.sha256 ||
          (s.downloadState && s.downloadState !== "ready"),
      )
    ) {
      this.setAccess({ packId: grant.packId, access: "none" });
      throw new ToolError("Selection expired. Ask the creator to share again.");
    }
    return visible;
  }

  propose(grant: Grant, batch: Batch) {
    this.check(grant);
    const previous = this.batches.get(grant.packId);
    if (grant.access === "selected" && grant.fillLimit && previous?.complete)
      throw new ToolError("The selection is already complete.");
    const entries =
      previous?.revision === batch.revision ? previous.suggestions : [];
    const merged = new Map(entries.map((item) => [item.stickerId, item]));
    for (const item of batch.suggestions) merged.set(item.stickerId, item);
    this.batches.set(grant.packId, {
      ...batch,
      complete:
        grant.access === "selected" && grant.fillLimit
          ? batch.complete || merged.size === grant.stickerIds.length
          : undefined,
      suggestions: [...merged.values()],
    });
    this.notify();
  }

  // Desktop IPC only. The agent can propose results but cannot choose the
  // limit, submit assignments to this method, or bypass the active grant.
  async applySelection(packId: string, revision: string) {
    const grant = this.grant(packId);
    const batch = this.batches.get(packId);
    if (
      grant.access !== "selected" ||
      !grant.fillLimit ||
      grant.revision !== revision ||
      batch?.revision !== revision ||
      !batch.complete
    )
      throw new ToolError("No completed selection for this draft.");
    const limit = grant.fillLimit;
    const ids = new Set(grant.stickerIds);
    const assignments = batch.suggestions.map(({ stickerId, emojis }) => {
      if (!ids.delete(stickerId)) throw new ToolError("Selection changed.");
      return { stickerId, emojis: rankedEmoji(emojis, limit) };
    });
    if (assignments.length) {
      await this.library.fillEmptyEmojis({ packId, assignments }, (current) => {
        this.check(grant);
        if (revision !== current || this.batches.get(packId) !== batch)
          throw new ToolError("The draft changed. Select the stickers again.");
      });
    }
    if (this.grants.get(packId) === grant)
      this.setAccess({ packId, access: "none" });
    return { packId, assignments };
  }

  private expirePendingPlans(packId: string) {
    for (const { plan } of this.plans.values())
      if (plan.packId === packId && plan.status === "pending")
        plan.status = "expired";
  }

  draftChanged(packId: string) {
    this.batches.delete(packId);
    this.expirePendingPlans(packId);
    this.notify(packId);
  }

  shared(packId: string, revision?: string) {
    const grant = this.grants.get(packId);
    if (
      grant?.access === "selected" &&
      revision !== undefined &&
      grant.revision !== revision
    ) {
      this.setAccess({ packId, access: "none" });
      return false;
    }
    return !!grant;
  }

  grant(packId: string) {
    const grant = this.grants.get(packId);
    if (!grant)
      throw new ToolError("Project access required in Sticker Smith.");
    return grant;
  }

  check(grant: Grant) {
    if (this.grants.get(grant.packId) !== grant)
      throw new ToolError("Access changed.");
  }

  prepare(grant: Grant, details: StickerPackDetails, shortName: string) {
    this.check(grant);
    const draft = fingerprint(details);
    for (const entry of this.plans.values()) {
      if (entry.grant !== grant || entry.plan.status !== "pending") continue;
      if (
        entry.draft === draft &&
        entry.plan.shortName === shortName &&
        Date.now() < entry.plan.expiresAt
      )
        return entry.plan;
      entry.plan.status = "expired";
    }
    const plan: Plan = {
      planId: randomUUID(),
      packId: grant.packId,
      title: details.pack.telegramTitle ?? details.pack.name,
      shortName,
      expiresAt: Date.now() + 15 * 60_000,
      status: "pending",
    };
    this.plans.set(plan.planId, { plan, draft, grant });
    this.notify();
    return plan;
  }

  private pending(id: string) {
    const entry = this.plans.get(id);
    if (
      !entry ||
      entry.plan.status !== "pending" ||
      Date.now() >= entry.plan.expiresAt
    )
      throw Error("Plan no longer available. Prepare a new plan.");
    this.check(entry.grant);
    return entry;
  }

  decline(id: string) {
    this.pending(id).plan.status = "declined";
    this.notify();
  }

  private async current(entry: Pending) {
    const details = await this.library.getPack(entry.plan.packId);
    this.pending(entry.plan.planId);
    if (fingerprint(details) !== entry.draft) {
      entry.plan.status = "expired";
      this.notify();
      throw Error("Draft changed. Prepare a new plan.");
    }
    return details;
  }

  async inspect(id: string) {
    const entry = this.pending(id);
    const details = await this.current(entry);
    const review = await this.telegram.inspectRelease(
      details,
      entry.plan.shortName,
    );
    await this.current(entry);
    this.pending(id).review = review;
    return review.view;
  }

  async approve(id: string, reviewId: string) {
    const entry = this.pending(id);
    const details = await this.current(entry);
    const { plan, review, grant } = this.pending(id);
    if (!review || review.view.reviewId !== reviewId)
      throw Error("Review the destination again.");
    // Consume the approval synchronously before yielding to a queued Telegram operation.
    plan.status = "sending";
    this.notify();
    const receipt = path.join(details.pack.rootPath, `.review-${id}.json`);
    const approvedAt = new Date().toISOString();
    const { account, coverPath, stickers, ...destination } = review.view;
    const summary = {
      ...destination,
      accountHash: fingerprint(review.userId),
      remote: review.remote,
      draft: review.draft,
      stickers: stickers.map(({ hash, action, emojis, before }) => ({
        hash,
        action,
        emojis,
        before,
      })),
    };
    const save = async () => {
      const temp = receipt + ".tmp";
      await fs.writeFile(
        temp,
        JSON.stringify({
          plan,
          review: summary,
          approvedAt,
          at: new Date().toISOString(),
        }),
        { mode: 0o600, flush: true },
      );
      await fs.rename(temp, receipt);
    };
    try {
      await save();
      await this.telegram.sendReviewedRelease(plan.packId, review, () => {
        this.check(grant);
        if (Date.now() >= plan.expiresAt) throw Error("Approval expired.");
      });
      plan.status = "sent";
    } catch (error) {
      plan.status = "failed";
      throw error;
    } finally {
      this.notify(plan.packId);
      await save();
    }
  }
}
