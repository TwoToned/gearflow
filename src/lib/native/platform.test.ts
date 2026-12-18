// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { detectPlatform, FORCE_SHELL_KEY, isShell } from "./platform";

type W = Window & { __RVLT_SHELL__?: unknown };

function setShell(value: unknown) {
  Object.defineProperty(window, "__RVLT_SHELL__", { value, configurable: true, writable: true });
}

afterEach(() => {
  delete (window as W).__RVLT_SHELL__;
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.unstubAllEnvs();
});

describe("detectPlatform", () => {
  it("is plain web with no shell", () => {
    expect(detectPlatform()).toEqual({ platform: "web", shellVersion: null, capabilities: [] });
    expect(detectPlatform(undefined)).toEqual({ platform: "web", shellVersion: null, capabilities: [] });
  });

  it("reads what the desktop shell defines", () => {
    setShell({ platform: "macos-shell", version: "0.1.0", capabilities: ["print.label"] });
    const info = detectPlatform();
    expect(info).toEqual({ platform: "macos-shell", shellVersion: "0.1.0", capabilities: ["print.label"] });
    expect(isShell(info)).toBe(true);
  });

  it("ignores a shell report that isn't the shell's shape", () => {
    for (const bad of [
      "macos-shell",
      { platform: "linux-shell", version: "0.1.0", capabilities: [] },
      { platform: "windows-shell", version: "latest", capabilities: [] },
      { platform: "ios-shell", version: "1.0.0" },
    ]) {
      setShell(bad);
      expect(detectPlatform().platform).toBe("web");
    }
  });

  it("drops capability keys that aren't plain keys", () => {
    setShell({ platform: "windows-shell", version: "1.2.3", capabilities: ["print.label", 7, "<script>", "Print"] });
    expect(detectPlatform().capabilities).toEqual(["print.label"]);
  });

  it("can be forced with ?__shell= outside production, and stays forced for the tab", () => {
    window.history.replaceState(null, "", "/?__shell=windows");
    expect(detectPlatform()).toEqual({ platform: "windows-shell", shellVersion: "0.0.0", capabilities: [] });
    window.history.replaceState(null, "", "/warehouse");
    expect(sessionStorage.getItem(FORCE_SHELL_KEY)).toBe("windows");
    expect(detectPlatform().platform).toBe("windows-shell");
    window.history.replaceState(null, "", "/?__shell=off");
    expect(detectPlatform().platform).toBe("web");
    expect(sessionStorage.getItem(FORCE_SHELL_KEY)).toBeNull();
  });

  it("never forces a shell in production builds", () => {
    vi.stubEnv("NODE_ENV", "production");
    window.history.replaceState(null, "", "/?__shell=macos");
    expect(detectPlatform().platform).toBe("web");
  });

  it("reports an installed PWA", () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q === "(display-mode: standalone)" })) as unknown as typeof window.matchMedia;
    try {
      expect(detectPlatform().platform).toBe("pwa");
    } finally {
      window.matchMedia = original;
    }
  });
});
