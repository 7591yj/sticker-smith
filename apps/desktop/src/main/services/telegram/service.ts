import { loadReview, resolveReview } from "./pack/projectReview";
import type {
  PackRevisionInput,
  PublishLocalPackInput,
  StickerPackDetails,
  ResolveReviewInput,
  TelegramEvent,
  TelegramState,
  UpdateTelegramPackInput,
} from "@sticker-smith/shared";

import type { LibraryService } from "../library/service";
import type { SettingsService } from "../settingsService";
import { TelegramAuthService, describeTdlibError } from "./auth/service";
import { TelegramMirrorService } from "./mirror/service";
import type { TelegramPackMutationServiceOptions } from "./pack/mutationTypes";
import { publishLocalPack, unlockUnsentDraft } from "./pack/publisher";
import {
  inspectRelease,
  sendReviewedRelease,
  type InspectedRelease,
} from "./pack/review";
import { updateTelegramPack } from "./pack/updater";
import { TelegramSecretsService } from "./secrets/service";
import { TelegramSyncService } from "./sync/service";
import { TelegramTdlibService } from "./tdlib/service";
import { nowIso } from "../../utils/timeUtils";

interface TelegramServiceOptions {
  secretsService?: TelegramSecretsService;
  tdlibService?: TelegramTdlibService;
  mirrorService?: TelegramMirrorService;
}

export class TelegramService {
  private readonly listeners = new Set<(event: TelegramEvent) => void>();
  private readonly auth: TelegramAuthService;
  private readonly syncService: TelegramSyncService;
  private readonly mutations: TelegramPackMutationServiceOptions;

  constructor(
    settingsService: SettingsService,
    private readonly libraryService: LibraryService,
    options: TelegramServiceOptions = {},
  ) {
    const secretsService =
      options.secretsService ?? new TelegramSecretsService(settingsService);
    const tdlibService = options.tdlibService ?? new TelegramTdlibService();
    const mirrorService =
      options.mirrorService ?? new TelegramMirrorService(libraryService);

    this.auth = new TelegramAuthService(settingsService, libraryService, {
      secretsService,
      tdlibService,
      emit: (event) => this.emit(event),
    });

    const services = {
      auth: this.auth,
      libraryService,
      mirrorService,
      emit: (event: TelegramEvent) => this.emit(event),
    };
    this.syncService = new TelegramSyncService(services);
    this.mutations = { ...services, syncService: this.syncService };

    tdlibService.subscribe({
      onAuthStateChanged: (payload) => {
        this.auth.lastRuntimeUpdate = this.auth.handleRuntimeUpdate(payload);
      },
      onRuntimeError: (error) => {
        this.auth.lastRuntimeUpdate = this.auth.updateState((current) => ({
          ...current,
          status:
            current.tdlib.apiId && current.tdlib.apiHashConfigured
              ? "awaiting_credentials"
              : "disconnected",
          lastError: describeTdlibError(error),
          message: describeTdlibError(error),
          updatedAt: nowIso(),
        }));
      },
    });
    this.syncService.attachToTdlib(tdlibService);
  }

  private pending = Promise.resolve();

  private serialize<T>(action: () => Promise<T>) {
    const result = this.pending.then(action);
    this.pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private emit(event: TelegramEvent) {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  subscribe(listener: (event: TelegramEvent) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async getState(): Promise<TelegramState> {
    return this.auth.getState();
  }

  async submitTdlibParameters(input: {
    apiId: string;
    apiHash: string;
  }): Promise<TelegramState> {
    return this.auth.submitTdlibParameters(input);
  }

  async submitPhoneNumber(input: {
    phoneNumber: string;
  }): Promise<TelegramState> {
    return this.auth.submitPhoneNumber(input);
  }

  async submitCode(input: { code: string }): Promise<TelegramState> {
    return this.auth.submitCode(input);
  }

  async submitPassword(input: { password: string }): Promise<TelegramState> {
    return this.auth.submitPassword(input);
  }

  async logout(): Promise<TelegramState> {
    return this.serialize(() => this.auth.logout());
  }

  async reset(): Promise<TelegramState> {
    return this.serialize(() => this.auth.reset());
  }

  async syncOwnedPacks(): Promise<void> {
    return this.serialize(() => this.syncService.syncOwnedPacks());
  }

  async getPacksWithPendingEdits(): Promise<
    { packId: string; name: string }[]
  > {
    return this.libraryService.getTelegramPacksWithPendingEdits();
  }

  async downloadPackMedia(input: { packId: string; force?: boolean }) {
    return this.serialize(() => this.syncService.downloadPackMedia(input));
  }

  inspectRelease(details: StickerPackDetails, shortName: string) {
    return this.serialize(() =>
      inspectRelease(this.mutations, details, shortName),
    );
  }

  sendReviewedRelease(
    packId: string,
    review: InspectedRelease,
    checkAccess: () => void,
  ) {
    return this.serialize(() =>
      sendReviewedRelease(this.mutations, packId, review, checkAccess),
    );
  }

  unlockUnsentDraft(input: PackRevisionInput) {
    return this.serialize(() => unlockUnsentDraft(this.mutations, input));
  }

  async publishLocalPack(input: PublishLocalPackInput) {
    return this.serialize(() => publishLocalPack(this.mutations, input));
  }

  review(packId: string) {
    return this.serialize(
      async () => (await loadReview(this.mutations, packId, "preview")).review,
    );
  }

  resolveReview(input: ResolveReviewInput) {
    return this.serialize(() => resolveReview(this.mutations, input));
  }

  async updateTelegramPack(input: UpdateTelegramPackInput) {
    return this.serialize(() => updateTelegramPack(this.mutations, input));
  }
}
