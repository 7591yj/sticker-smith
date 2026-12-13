import os from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { configureTestKeychain } from "../src/main/config/testKeychain";

function createApp(profile = "/tmp/smoke/profile") {
  return {
    isPackaged: false,
    commandLine: {
      getSwitchValue: (name: string) =>
        name === "user-data-dir" ? profile : "",
      hasSwitch: vi.fn(() => false),
      appendSwitch: vi.fn(),
      appendArgument: vi.fn(),
      removeSwitch: vi.fn(),
    },
  };
}

describe("macOS test keychain", () => {
  beforeEach(() => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    vi.spyOn(os, "tmpdir").mockReturnValue("/tmp/smoke");
    vi.spyOn(os, "homedir").mockReturnValue("/tmp/smoke");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses a mock keychain when a smoke test sets HOME and TMPDIR to the same directory", () => {
    const app = createApp();
    expect(configureTestKeychain(app)).toBe(true);
    expect(app.commandLine.appendSwitch).toHaveBeenCalledWith(
      "use-mock-keychain",
    );
  });

  it("recognizes an explicit mock keychain without adding the switch twice", () => {
    const app = createApp();
    app.commandLine.hasSwitch.mockReturnValue(true);
    expect(configureTestKeychain(app)).toBe(true);
    expect(app.commandLine.appendSwitch).not.toHaveBeenCalled();
  });

  it.each(["", "/tmp/smoke-other", "/tmp/smoke/../real"])(
    "leaves an unisolated profile alone (%s)",
    (profile) => {
      const app = createApp(profile);
      expect(configureTestKeychain(app)).toBe(false);
      expect(app.commandLine.appendSwitch).not.toHaveBeenCalled();
    },
  );

  it("leaves the login home alone even if TMPDIR points there", () => {
    const home = os.userInfo().homedir;
    vi.mocked(os.homedir).mockReturnValue(home);
    vi.mocked(os.tmpdir).mockReturnValue(home);
    expect(configureTestKeychain(createApp(`${home}/profile`))).toBe(false);
  });

  it("keeps the real keychain for a persistent development home", () => {
    vi.mocked(os.homedir).mockReturnValue("/Users/developer");
    expect(configureTestKeychain(createApp("/Users/developer/profile"))).toBe(
      false,
    );
  });

  it("leaves packaged apps and other platforms alone", () => {
    expect(configureTestKeychain({ ...createApp(), isPackaged: true })).toBe(
      false,
    );
    vi.mocked(os.platform).mockReturnValue("linux");
    expect(configureTestKeychain(createApp())).toBe(false);
  });
});
