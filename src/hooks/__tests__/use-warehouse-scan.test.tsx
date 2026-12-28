// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useWarehouseScan, type WarehouseScanDeps } from "@/hooks/use-warehouse-scan";

function setup(over: Partial<WarehouseScanDeps> = {}) {
  const undo = vi.fn();
  const deps: WarehouseScanDeps = {
    stage: "pick",
    mode: "prep",
    lookup: vi.fn().mockResolvedValue({ found: true, type: "serialized", lineItemId: "l1", assetId: "a1", assetName: "SM58" }),
    context: () => ({ containersByTag: new Map([["CASE-1", { id: "c1", label: "LX-04" }]]) }),
    setCase: vi.fn(),
    verifyKitMember: vi.fn(),
    actKit: vi.fn().mockResolvedValue({ text: "Kit prepped" }),
    act: vi.fn().mockResolvedValue({ text: "Prepped SM58", undo }),
    describe: vi.fn().mockReturnValue({ text: "SM58 · Needs check", tone: "warning", action: { label: "Run check", onSelect: vi.fn() } }),
    borrow: vi.fn().mockResolvedValue({ text: "Prepped from kit" }),
    addAndAct: vi.fn().mockResolvedValue({ text: "Added and prepped" }),
    play: vi.fn(),
    ...over,
  };
  const hook = renderHook(() => useWarehouseScan(deps));
  return { deps, undo, hook };
}

describe("useWarehouseScan: one pipeline", () => {
  it("a unit on the job acts, and the strip undo IS the writer's closure", async () => {
    const { deps, undo, hook } = setup();
    await act(async () => { await hook.result.current.scan(" SM-1 "); });
    expect(deps.lookup).toHaveBeenCalledWith("SM-1", "pick");
    expect(hook.result.current.entries[0]).toMatchObject({ tone: "success", text: "Prepped SM58" });
    expect(hook.result.current.entries[0].undo).toBe(undo);
    expect(deps.play).toHaveBeenCalledWith("success");
  });
  it("a case tag sets the active case without a lookup", async () => {
    const { deps, hook } = setup();
    await act(async () => { await hook.result.current.scan("CASE-1"); });
    expect(deps.setCase).toHaveBeenCalledWith("c1");
    expect(deps.lookup).not.toHaveBeenCalled();
    expect(hook.result.current.entries[0].text).toBe("Active case: LX-04");
  });
  it("check mode never writes: it describes with a Run check action", async () => {
    const { deps, hook } = setup({ mode: "check" });
    await act(async () => { await hook.result.current.scan("SM-1"); });
    expect(deps.act).not.toHaveBeenCalled();
    expect(hook.result.current.entries[0]).toMatchObject({ tone: "warning", action: { label: "Run check" } });
  });
  it("a failed write is an error entry in the same tick, never silent", async () => {
    const { hook } = setup({ act: vi.fn().mockRejectedValue(new Error("Item is not prepped")) });
    await act(async () => { await hook.result.current.scan("SM-1"); });
    expect(hook.result.current.entries[0]).toMatchObject({ tone: "error", text: "Item is not prepped" });
  });
  it("offline lookup failure is a neutral entry", async () => {
    const { hook } = setup({ lookup: vi.fn().mockRejectedValue(new TypeError("fetch")), isOffline: () => true });
    await act(async () => { await hook.result.current.scan("SM-1"); });
    expect(hook.result.current.entries[0]).toMatchObject({ tone: "neutral", text: "SM-1 not saved — needs signal" });
  });
  it("offline with a durable queue: saved on this phone, no lookup is attempted", async () => {
    const lookup = vi.fn();
    const saveOffline = vi.fn().mockReturnValue(true);
    const { hook } = setup({ lookup, isOffline: () => true, saveOffline });
    await act(async () => { await hook.result.current.scan("SM-1"); });
    expect(lookup).not.toHaveBeenCalled();
    expect(saveOffline).toHaveBeenCalledWith("SM-1");
    expect(hook.result.current.entries[0]).toMatchObject({ tone: "neutral", text: "SM-1 saved on this phone · syncs when back online" });
  });
  it("a durable save that fails still says not saved", async () => {
    const { hook } = setup({ lookup: vi.fn(), isOffline: () => true, saveOffline: () => false });
    await act(async () => { await hook.result.current.scan("SM-1"); });
    expect(hook.result.current.entries[0]).toMatchObject({ text: "SM-1 not saved — needs signal" });
  });
  describe("gear the job has no line left for", () => {
    const foreign = { lookup: vi.fn().mockResolvedValue({ found: true, type: "serialized", reason: "not_on_project", modelId: "m", assetId: "x1", assetName: "X" }) };
    const offered = async (over: Partial<WarehouseScanDeps> = {}) => {
      const s = setup({ ...foreign, ...over });
      await act(async () => { await s.hook.result.current.scan(" X-1 "); });
      return { ...s, entry: s.hook.result.current.entries[0] };
    };
    it("offers Add as internal item, carrying the scanned tag, and one tap adds and preps it with the write's own Undo", async () => {
      const undo = vi.fn();
      const { deps, hook, entry } = await offered({ addAndAct: vi.fn().mockResolvedValue({ text: "Added as Internal: X", undo }) });
      expect(entry).toMatchObject({ tone: "error", tag: "X-1", offer: "new", action: { label: "Add as internal item" } });
      await act(async () => { await entry.action!.onSelect(); });
      expect(deps.addAndAct).toHaveBeenCalledWith(expect.objectContaining({ modelId: "m", assetId: "x1", name: "X" }), "X-1");
      expect(hook.result.current.entries).toHaveLength(1);
      expect(hook.result.current.entries[0]).toMatchObject({ tone: "success", text: "Added as Internal: X", tag: "X-1" });
      expect(hook.result.current.entries[0].undo).toBe(undo);
      expect(hook.result.current.entries[0].offer).toBeUndefined();
    });
    it("one scan adds once, however often the button is tapped", async () => {
      const { deps, entry } = await offered();
      await act(async () => { await Promise.all([entry.action!.onSelect(), entry.action!.onSelect()]); });
      await act(async () => { await entry.action!.onSelect(); });
      expect(deps.addAndAct).toHaveBeenCalledTimes(1);
    });
    it("a refused add says why and offers again", async () => {
      const addAndAct = vi.fn().mockRejectedValueOnce(new Error("This asset is booked on P2")).mockResolvedValue({ text: "Added as Internal: X" });
      const { hook, entry } = await offered({ addAndAct });
      await act(async () => { await entry.action!.onSelect(); });
      expect(hook.result.current.entries).toHaveLength(1);
      expect(hook.result.current.entries[0]).toMatchObject({ tone: "error", text: "This asset is booked on P2", offer: "again", tag: "X-1" });
      await act(async () => { await hook.result.current.entries[0].action!.onSelect(); });
      expect(addAndAct).toHaveBeenCalledTimes(2);
    });
    it("no signal: nothing is tried and the offer stays", async () => {
      let offline = false;
      const { deps, hook, entry } = await offered({ isOffline: () => offline });
      offline = true;
      await act(async () => { await entry.action!.onSelect(); });
      expect(deps.addAndAct).not.toHaveBeenCalled();
      expect(hook.result.current.entries[0]).toMatchObject({ text: "X not added — needs signal", action: { label: "Add as internal item" } });
      offline = false;
      await act(async () => { await hook.result.current.entries[0].action!.onSelect(); });
      expect(deps.addAndAct).toHaveBeenCalledTimes(1);
    });
  });
  it("keeps the last five, newest first", async () => {
    const { hook } = setup();
    for (let i = 0; i < 7; i++) await act(async () => { await hook.result.current.scan(`T${i}`); });
    expect(hook.result.current.entries).toHaveLength(5);
  });
});
