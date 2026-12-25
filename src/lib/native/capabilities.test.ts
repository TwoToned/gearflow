// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { capabilityAvailable, loadCapability } from "./capabilities";
import type { PlatformInfo } from "./platform";

const shell = (capabilities: string[]): PlatformInfo => ({ platform: "macos-shell", shellVersion: "0.2.0", capabilities });
type W = Window & { __TAURI__?: unknown };

afterEach(() => {
  delete (window as W).__TAURI__;
});

describe("capabilities", () => {
  it("is unavailable in a browser", () => {
    expect(capabilityAvailable("print.label", { platform: "web", shellVersion: null, capabilities: [] })).toBe(false);
  });

  it("is unavailable when the shell doesn't list it (an older shell)", () => {
    (window as W).__TAURI__ = { core: { invoke: vi.fn() } };
    expect(capabilityAvailable("print.label", shell([]))).toBe(false);
    expect(loadCapability("print.label", shell([]))).toBeNull();
  });

  it("is unavailable when the bridge isn't there, even if the report says so", () => {
    expect(capabilityAvailable("print.label", shell(["print.label"]))).toBe(false);
  });

  it("calls the shell's commands with only a printer id and the ZPL", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    (window as W).__TAURI__ = { core: { invoke } };
    const api = loadCapability("print.label", shell(["print.label"]));
    expect(api).not.toBeNull();
    await api!.printZpl("p1", "^XA^XZ");
    expect(invoke).toHaveBeenCalledWith("print_label", { printerId: "p1", zpl: "^XA^XZ" });
    await api!.listPrinters();
    expect(invoke).toHaveBeenCalledWith("list_printers");
  });
});
