// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  query: vi.fn(),
  move: vi.fn(),
  undoUpdate: vi.fn(),
  reportIssue: vi.fn(),
  undoReport: vi.fn(),
  announce: vi.fn(),
  toast: vi.fn(),
  scanTarget: { current: null as null | ((v: string) => void) },
}));

vi.mock("convex/react", () => ({ useConvex: () => ({ query: h.query }), useConvexAuth: () => ({ isAuthenticated: true }) }));
vi.mock("@/hooks/use-server-query", () => ({
  useServerQuery: (o: { enabled?: boolean }) => ({
    data: o.enabled ? { units: [{ id: "a1", assetTag: "A1", name: "Aura", binId: null, binName: null }, { id: "a2", assetTag: "A2", name: "Aura", binId: "b2", binName: "B2" }], truncated: false, cap: 500 } : undefined,
  }),
}));
vi.mock("@/components/scanner/scan-target", () => ({ useScanTarget: (fn: (v: string) => void) => { h.scanTarget.current = fn; }, useScanPanelHost: () => null }));
vi.mock("@/hooks/use-asset-writes", () => ({ useAssetWrites: () => ({ move: h.move, undoUpdate: h.undoUpdate }) }));
vi.mock("@/hooks/use-incident-writes", () => ({ useIncidentWrites: () => ({ reportIssue: h.reportIssue, undoReport: h.undoReport }) }));
vi.mock("@/lib/list-write-toast", async (orig) => ({ ...(await orig<typeof import("@/lib/list-write-toast")>()), announceListWrite: h.announce }));
vi.mock("sonner", () => ({ toast: Object.assign(h.toast, { success: vi.fn(), error: vi.fn() }) }));

import { useLocationCount } from "@/components/locations/record/use-location-count";

const setup = (over: Partial<Parameters<typeof useLocationCount>[0]> = {}) => {
  const fallbackScan = vi.fn();
  const onChanged = vi.fn();
  const hook = renderHook(() => useLocationCount({ orgId: "org1", placeId: "wa", placeName: "Warehouse A", bins: [{ id: "b2", name: "B2" }], fallbackScan, onChanged, mayMove: true, mayReport: true, ...over }));
  return { ...hook, fallbackScan, onChanged };
};

describe("useLocationCount", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.move.mockResolvedValue({ id: "zz", undoable: true, auditId: "aud1" });
    h.reportIssue.mockImplementation(async () => ({ id: "rec", auditId: "aud-r" }));
    h.query.mockImplementation(async (ref: unknown, args: { assetId?: string }) => {
      if (args && "value" in (args as object)) return { url: "/assets/registry/zz", label: "ZZ", guard: null };
      return { id: args.assetId, assetTag: "ZZ", name: "Aura", status: "AVAILABLE", recordedIn: "Warehouse B" };
    });
  });

  it("a scan while the count is closed goes to Scan to put away", () => {
    const { fallbackScan } = setup();
    act(() => h.scanTarget.current!("ZZ"));
    expect(fallbackScan).toHaveBeenCalledWith("ZZ");
  });

  it("an open count reads the tag through the shared lookup and lists a foreign unit as Unexpected", async () => {
    const { result } = setup();
    act(() => result.current.openCount());
    await waitFor(() => expect(result.current.result?.total).toBe(2));
    act(() => h.scanTarget.current!("ZZ"));
    await waitFor(() => expect(result.current.result?.unexpected.map((u) => u.tag)).toEqual(["ZZ"]));
    expect(result.current.result?.unexpected[0].recordedIn).toBe("Warehouse B");
  });

  it("Move here is the unit's own Move into the place (or the chosen bin), its Undo is that write's exact undoUpdate", async () => {
    const { result, onChanged } = setup();
    act(() => result.current.openCount());
    await waitFor(() => expect(result.current.state).not.toBeNull());
    act(() => h.scanTarget.current!("ZZ"));
    await waitFor(() => expect(result.current.result?.unexpected).toHaveLength(1));
    act(() => result.current.setBinId("b2"));
    await act(async () => { await result.current.moveHere!(result.current.result!.unexpected[0]); });
    expect(h.move).toHaveBeenCalledWith("zz", "b2");
    expect(onChanged).toHaveBeenCalled();
    expect(result.current.result?.unexpected).toHaveLength(0);
    const undo = h.announce.mock.calls[0][0].performUndo as () => Promise<void>;
    await act(async () => { await undo(); });
    expect(h.undoUpdate).toHaveBeenCalledWith("zz", "aud1");
    expect(result.current.result?.unexpected).toHaveLength(1);
  });

  it("Report missing is Report issue as Lost / missing with no photo; ONE Undo reverses every report from its own audit id", async () => {
    const { result } = setup();
    act(() => result.current.openCount());
    await waitFor(() => expect(result.current.result?.missing).toHaveLength(2));
    await act(async () => { await result.current.reportMissing!(result.current.result!.missing); });
    expect(h.reportIssue).toHaveBeenCalledTimes(2);
    expect(h.reportIssue.mock.calls[0][0]).toMatchObject({ incidentType: "LOST_MISSING", photos: [], assetId: "a1" });
    expect(result.current.result?.missing).toHaveLength(0);
    const undo = h.announce.mock.calls[0][0].performUndo as () => Promise<void>;
    await act(async () => { await undo(); });
    expect(h.undoReport).toHaveBeenCalledTimes(2);
    expect(h.undoReport).toHaveBeenCalledWith("a1", "aud-r");
    expect(result.current.result?.missing).toHaveLength(2);
  });

  it("a caller without the writes gets no resolve verbs", () => {
    const { result } = setup({ mayMove: false, mayReport: false });
    expect(result.current.moveHere).toBeUndefined();
    expect(result.current.reportMissing).toBeUndefined();
  });

  it("closing discards the session (nothing is stored)", async () => {
    const { result } = setup();
    act(() => result.current.openCount());
    await waitFor(() => expect(result.current.state).not.toBeNull());
    act(() => result.current.toggleTick("a1"));
    act(() => result.current.close());
    expect(result.current.state).toBeNull();
    expect(result.current.open).toBe(false);
  });
});
