// @vitest-environment jsdom
//
// The run's read gate (docs/designs/scanner-run-mode.md §6a): while a question pauses the run a read is dropped (never
// replayed), a run-bar form can take the next read first, and `cameraOpen` follows the dock camera.
import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

vi.mock("@/components/scanner/scan-target", () => ({ useScanPanelHost: () => null }));
vi.mock("@/components/scanner/use-live-scan-panel", () => ({ useLiveScanPanel: () => null }));

import { useSmartScanner } from "../use-smart-scanner";

const base = { orgId: "o", projectId: "p", projectNumber: "1", projectName: "Job", stage: "pick" as const, entries: [], saved: [], setStage: vi.fn() };

describe("useSmartScanner read gate", () => {
  it("drops a read while paused, and passes it through once the question is answered", () => {
    const scan = vi.fn();
    const onPausedRead = vi.fn();
    const { result, rerender } = renderHook((p: { paused: string | null }) => useSmartScanner({ ...base, scan, onPausedRead, paused: p.paused }), { initialProps: { paused: "Paused" as string | null } });
    act(() => result.current.onScan("AURA-01"));
    expect(scan).not.toHaveBeenCalled();
    expect(onPausedRead).toHaveBeenCalledTimes(1);
    rerender({ paused: null });
    act(() => result.current.onScan("AURA-02"));
    expect(scan).toHaveBeenCalledWith("AURA-02");
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it("a run-bar form takes the read before the pipeline, even while paused", () => {
    const scan = vi.fn();
    const intercept = vi.fn(() => true);
    const { result } = renderHook(() => useSmartScanner({ ...base, scan, intercept, paused: "Paused" }));
    act(() => result.current.onScan("CASE-9"));
    expect(intercept).toHaveBeenCalledWith("CASE-9");
    expect(scan).not.toHaveBeenCalled();
  });

  it("cameraOpen follows the dock camera", () => {
    const { result } = renderHook(() => useSmartScanner({ ...base, scan: vi.fn() }));
    expect(result.current.cameraOpen).toBe(false);
    act(() => result.current.onCameraOpenChange(true));
    expect(result.current.cameraOpen).toBe(true);
    act(() => result.current.onCameraOpenChange(false));
    expect(result.current.cameraOpen).toBe(false);
  });
});
