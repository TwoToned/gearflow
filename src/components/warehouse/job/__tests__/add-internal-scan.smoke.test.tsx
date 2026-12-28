// @vitest-environment jsdom
//
// `Add as internal item` on a scan (FEATUREDOCS/12 "Smart scanner"): the scanned unit goes on the job as its own
// Internal line and packs into the active case in one tap; its Undo takes it off again; a model with checks goes through
// the run's own check timing; a refused add rejects with the server's words so the offer can stand.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { ConvexError } from "convex/values";

const server = vi.hoisted(() => ({ prepItemDirect: vi.fn(), deprepItemsBatch: vi.fn(), pullItem: vi.fn(), prepItemsBatch: vi.fn() }));
vi.mock("@/server/check-records", () => server);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/show-error", () => ({ showError: vi.fn() }));

import type { ScanCheckMode } from "@/components/warehouse/scan-prep-dialogs";
import { useScanPrep } from "../use-scan-prep";
import { useScanPrompts } from "../use-scan-prompts";

const quickAdd = vi.fn();
const removeInternalLine = vi.fn();
const setCheckFormData = vi.fn();
const OFFER = { kind: "offerAdd" as const, name: "Lamp", modelId: "m1", assetId: "a9", bulkAssetId: null, isBulk: false };
const added = (checks: number) => ({ id: "new", modelId: "m1", assetId: "a9", model: { _count: { modelCheckItems: checks } } });

function setup(mode: ScanCheckMode = "ask", canRemove = true) {
  const { result } = renderHook(() => {
    const prompts = useScanPrompts();
    const prep = useScanPrep({
      projectId: "P1", lineItems: [], prompts, checkFlow: { setCheckFormData, setCheckFormOpen: vi.fn(), startCheckQueue: vi.fn() } as never,
      cases: { selectedContainer: "LX-02", activeContainerId: "c1", ensureContainerIfNeeded: async () => {} } as never,
      warehouseWrites: { quickAddAndCheckOut: quickAdd } as never, scanFeedback: { play: vi.fn() } as never, canUndoPrep: true, invalidate: vi.fn(),
      clearAccessoryVerification: vi.fn(), scanInputRef: { current: null }, checkTiming: { mode, onChange: vi.fn() },
      removeInternalLine: canRemove ? removeInternalLine : undefined,
    });
    return { prompts, prep };
  });
  return result;
}
type Outcome = Awaited<ReturnType<ReturnType<typeof useScanPrep>["addInternal"]>>;
async function addIt(r: ReturnType<typeof setup>): Promise<Outcome> {
  let out!: Outcome;
  await act(async () => { out = await r.current.prep.addInternal(OFFER, "LAMP-9"); });
  return out;
}

beforeEach(() => {
  [...Object.values(server), quickAdd, removeInternalLine, setCheckFormData].forEach((f) => f.mockReset().mockResolvedValue(undefined));
  quickAdd.mockResolvedValue(added(0));
});

describe("addInternal", () => {
  it("adds the scanned unit and packs it into the active case; Undo de-preps it and takes the line off", async () => {
    const out = await addIt(setup());
    expect(quickAdd).toHaveBeenCalledWith("P1", expect.objectContaining({ modelId: "m1", assetId: "a9", quantity: 1 }));
    expect(server.prepItemDirect).toHaveBeenCalledWith("P1", "new", "a9", undefined, "LX-02", undefined, "c1");
    expect(out).toMatchObject({ text: "Added as Internal: Lamp" });
    await act(async () => { await out.undo!(); });
    expect(server.deprepItemsBatch).toHaveBeenCalledWith("P1", [{ lineItemId: "new", quantity: 1 }]);
    expect(removeInternalLine).toHaveBeenCalledWith("new");
  });

  it("offers no Undo to someone who can't remove Internal gear", async () => {
    expect((await addIt(setup("ask", false))).undo).toBeUndefined();
  });

  it("a model with checks follows the run's check timing: asked, on the form, or held", async () => {
    quickAdd.mockResolvedValue(added(2));
    const ask = setup("ask");
    expect(await addIt(ask)).toMatchObject({ tone: "warning", text: "Added as Internal: Lamp, prep check to run" });
    expect(ask.current.prompts.head).toMatchObject({ kind: "checkMode", target: { lineItemId: "new", assetId: "a9" } });

    await addIt(setup("inline"));
    expect(setCheckFormData).toHaveBeenCalledWith(expect.objectContaining({ lineItemId: "new", assetId: "a9", modelId: "m1", assetTag: "LAMP-9" }));

    const batch = setup("batch");
    await addIt(batch);
    expect(batch.current.prep.toCheck).toBe(1);
    expect(server.prepItemDirect).not.toHaveBeenCalled();
  });

  it("a refused add rejects with the server's words and packs nothing", async () => {
    quickAdd.mockRejectedValue(new ConvexError({ code: "ASSET_DOUBLE_BOOKED", message: "This asset is booked on P2 — Other during those dates." }));
    const r = setup();
    await act(async () => { await expect(r.current.prep.addInternal(OFFER, "LAMP-9")).rejects.toThrow("This asset is booked on P2"); });
    expect(server.prepItemDirect).not.toHaveBeenCalled();
  });

  it("a pack that fails after the add says so and never rejects, so it can't be added twice", async () => {
    server.prepItemDirect.mockRejectedValue(new Error("nope"));
    expect(await addIt(setup())).toMatchObject({ tone: "warning", text: "Added as Internal: Lamp, not prepped yet. Scan it again." });
  });
});
