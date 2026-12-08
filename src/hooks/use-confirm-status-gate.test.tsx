// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

const query = vi.fn();
vi.mock("convex/react", () => ({ useConvex: () => ({ query }) }));

import { useConfirmStatusGate } from "./use-confirm-status-gate";

describe("useConfirmStatusGate: closing a job with gear out", () => {
  beforeEach(() => query.mockReset());

  it("marking Completed with gear out holds the change for a heads-up; confirming proceeds once", async () => {
    query.mockResolvedValue({ lines: 3, truncated: false });
    const onProceed = vi.fn();
    const { result } = renderHook(() => useConfirmStatusGate("org", onProceed));
    await act(() => result.current.requestStatusChange("p1", "RETURNED", "COMPLETED"));
    expect(onProceed).not.toHaveBeenCalled();
    expect(result.current.pending?.impact).toMatchObject({ gearOutLines: 3, closingTo: "COMPLETED" });
    act(() => result.current.confirmPending());
    expect(onProceed).toHaveBeenCalledWith("p1", "COMPLETED");
  });

  it("nothing out, or an already-closed job: proceeds at once", async () => {
    const onProceed = vi.fn();
    const { result } = renderHook(() => useConfirmStatusGate("org", onProceed));
    query.mockResolvedValue({ lines: 0, truncated: false });
    await act(() => result.current.requestStatusChange("p1", "RETURNED", "INVOICED"));
    query.mockResolvedValue({ lines: 2, truncated: false });
    await act(() => result.current.requestStatusChange("p2", "COMPLETED", "INVOICED"));
    expect(onProceed.mock.calls).toEqual([["p1", "INVOICED"], ["p2", "INVOICED"]]);
    expect(query.mock.calls.length).toBe(1); // Completed → Invoiced is not a new close: no read.
  });

  it("any other transition never reads", async () => {
    const onProceed = vi.fn();
    const { result } = renderHook(() => useConfirmStatusGate("org", onProceed));
    await act(() => result.current.requestStatusChange("p1", "CHECKED_OUT", "RETURNED"));
    expect(query).not.toHaveBeenCalled();
    expect(onProceed).toHaveBeenCalledWith("p1", "RETURNED");
  });
});
