import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  normalizeKeytarModule,
  TelegramSecretsService,
} from "../src/main/services/telegram/secrets/service";

class FakeSettingsService {
  constructor(private readonly root: string) {}

  getLibraryRoot() {
    return this.root;
  }
}

class FakeKeytar {
  private readonly secrets = new Map<string, string>();

  async getPassword(service: string, account: string) {
    return this.secrets.get(`${service}:${account}`) ?? null;
  }

  async setPassword(service: string, account: string, password: string) {
    this.secrets.set(`${service}:${account}`, password);
  }

  async deletePassword(service: string, account: string) {
    return this.secrets.delete(`${service}:${account}`);
  }
}

describe("normalizeKeytarModule", () => {
  it("accepts direct and default-wrapped keytar CommonJS exports", () => {
    const keytar = new FakeKeytar();

    expect(normalizeKeytarModule(keytar)).toBe(keytar);
    expect(normalizeKeytarModule({ default: keytar })).toBe(keytar);
    expect(normalizeKeytarModule({})).toBeNull();
  });
});

describe("TelegramSecretsService", () => {
  const cleanup: string[] = [];

  async function createTempRoot() {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "sticker-smith-secrets-"));
    cleanup.push(root);
    return root;
  }

  async function writeFallbackSecrets(root: string, data: unknown) {
    await fs.mkdir(path.join(root, "telegram"), { recursive: true });
    await fs.writeFile(
      path.join(root, "telegram", "secrets.json"),
      JSON.stringify(data, null, 2),
    );
  }

  afterEach(async () => {
    await Promise.all(
      cleanup
        .splice(0)
        .map((root) => fs.rm(root, { recursive: true, force: true })),
    );
  });

  it("refuses new plaintext secrets when keychain and safeStorage are unavailable", async () => {
    const root = await createTempRoot();

    const service = new TelegramSecretsService(
      new FakeSettingsService(root) as never,
      {
        keytar: null,
        safeStorage: {
          isEncryptionAvailable: () => false,
          encryptString: () => {
            throw new Error("encryptString should not be called");
          },
          decryptString: () => {
            throw new Error("decryptString should not be called");
          },
        },
      },
    );

    await expect(
      service.setSecret("default", "api_hash", "secret-hash"),
    ).rejects.toThrow(/protected storage/);
    expect(await service.getSecret("default", "api_hash")).toBeNull();
    await expect(
      fs.access(path.join(root, "telegram", "secrets.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reads legacy safeStorage-backed fallback secrets", async () => {
    const root = await createTempRoot();

    await writeFallbackSecrets(root, {
      schemaVersion: 1,
      secrets: {
        "default:api_hash": Buffer.from("enc:legacy-secret").toString("base64"),
      },
    });

    const service = new TelegramSecretsService(
      new FakeSettingsService(root) as never,
      {
        keytar: null,
        safeStorage: {
          isEncryptionAvailable: () => true,
          encryptString: (value: string) => Buffer.from(`enc:${value}`),
          decryptString: (value: Buffer) => value.toString("utf8").replace(/^enc:/, ""),
        },
      },
    );

    expect(await service.getSecret("default", "api_hash")).toBe("legacy-secret");
  });

  it("fails clearly when encrypted fallback secrets cannot be decrypted in the current environment", async () => {
    const root = await createTempRoot();

    await writeFallbackSecrets(root, {
      schemaVersion: 2,
      secrets: {
        "default:api_hash": {
          storage: "safe_storage",
          value: Buffer.from("enc:secret").toString("base64"),
        },
      },
    });

    const service = new TelegramSecretsService(
      new FakeSettingsService(root) as never,
      {
        keytar: null,
        safeStorage: {
          isEncryptionAvailable: () => false,
          encryptString: (value: string) => Buffer.from(value),
          decryptString: (value: Buffer) => value.toString("utf8"),
        },
      },
    );

    await expect(service.getSecret("default", "api_hash")).rejects.toThrow(
      "cannot unlock previously encrypted Telegram credentials",
    );
  });

  it("reads plaintext fallback secrets before a later keychain migration", async () => {
    const root = await createTempRoot();

    const keytar = new FakeKeytar();
    await writeFallbackSecrets(root, {
      schemaVersion: 2,
      secrets: {
        "default:api_hash": {
          storage: "plain_text",
          value: "plain-secret",
        },
      },
    });

    const service = new TelegramSecretsService(
      new FakeSettingsService(root) as never,
      {
        keytar,
        safeStorage: null,
      },
    );

    expect(await service.getSecret("default", "api_hash")).toBe("plain-secret");
    await service.setSecret("default", "api_hash", "migrated-secret");
    expect(await keytar.getPassword("Sticker Smith", "default:api_hash")).toBe(
      "migrated-secret",
    );
    await expect(
      fs.readFile(path.join(root, "telegram", "secrets.json"), "utf8"),
    ).resolves.not.toContain("plain-secret");
  });
});
