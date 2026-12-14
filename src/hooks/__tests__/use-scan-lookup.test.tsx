// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";

const query = vi.fn();
vi.mock("convex/react", () => ({ useConvex: () => ({ query }) }));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org_1" } }) }));
let canLookUp = true;
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => canLookUp }));

import { useScanLookup, scanOpenLabel, scanJobs } from "@/hooks/use-scan-lookup";

describe("useScanLookup", () => {
  it("no permission: says so without calling the server", async () => {
    canLookUp = false;
    const { result } = renderHook(() => useScanLookup());
    await act(async () => result.current.run("AURA-01"));
    expect(result.current.state).toEqual({ status: "noPermission", value: "AURA-01" });
    expect(query).not.toHaveBeenCalled();
    canLookUp = true;
  });

  it("offline reads as the error state, not a hang", async () => {
    const spy = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { result } = renderHook(() => useScanLookup());
    await act(async () => result.current.run("AURA-01"));
    expect(result.current.state.status).toBe("error");
    spy.mockRestore();
  });

  it("labels the open CTA by where the target lives", () => {
    expect(scanOpenLabel("/kits/k1")).toBe("Open kit ›");
    expect(scanOpenLabel("/assets/registry/a1")).toBe("Open asset ›");
    expect(scanOpenLabel("/test-and-tag/t1")).toBe("Open test record ›");
  });

  it("found: keeps the jobs the tag is on, one row per job + state", async () => {
    const a = { projectId: "p1", projectNumber: "261203", projectName: "Expo", lineItemId: "l1", state: "out" as const, quantity: 1 };
    query.mockResolvedValueOnce({ url: "/assets/registry/a1", label: "Asset AURA-01", activity: [a, { ...a, lineItemId: "l2", quantity: 2 }, { ...a, projectId: "p2", state: "to_pick" as const }], guard: null });
    const { result } = renderHook(() => useScanLookup());
    await act(async () => result.current.run("AURA-01"));
    const state = result.current.state;
    expect(state.status === "found" && state.jobs.map((j) => [j.projectId, j.state, j.quantity])).toEqual([["p1", "out", 3], ["p2", "to_pick", 1]]);
  });

  it("scanJobs drops the line id", () => {
    expect(scanJobs([{ projectId: "p", projectNumber: "1", projectName: "n", state: "packed", quantity: 1 }])).toEqual([{ projectId: "p", projectNumber: "1", projectName: "n", state: "packed", quantity: 1 }]);
  });
});
