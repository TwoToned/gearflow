// @vitest-environment jsdom
// A scanned kit goes through the ONE deploy gate: unpacked extras stop the commit for review, exactly like a loose
// line's accessories; a reviewed scan (or a kit with nothing to decide) commits.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { ReviewScanError, type SavedScan } from "@/lib/scan-intake";
import type { LineItem } from "@/components/warehouse/warehouse-types";

const mutation = vi.fn(async () => ({ confirmed: true }));
vi.mock("convex/react", () => ({ useConvex: () => ({ mutation, query: vi.fn() }), useConvexAuth: () => ({ isAuthenticated: true }) }));
vi.mock("@/server/warehouse", () => ({ lookupAssetForScan: vi.fn(async () => ({ found: true, type: "kit", kitId: "k1", lineItemId: "kl1" })) }));
type Processor = (entry: SavedScan, assertCurrent: () => void, save: (e: SavedScan) => void) => Promise<void>;
let processor: Processor | null = null;
vi.mock("@/hooks/use-durable-scan-intake", () => ({
  useDurableScanIntake: (_s: unknown, _v: unknown, p: Processor) => { processor = p; return { capture: vi.fn() }; },
}));

import { useDurableScans } from "@/components/warehouse/job/use-durable-scans";

const kitLine = { id: "kl1", kitId: "k1", isKitChild: false, status: "CONFIRMED", prepStatus: "PACKED", childLineItems: [] } as unknown as LineItem;
const entry = (effect?: SavedScan["effect"]): SavedScan => ({
  id: "op1", orgId: "o1", userId: "u1", projectId: "p1", expectedVersionId: "v1", raw: "KIT-1", operation: "deploy",
  condition: "GOOD", notes: "", state: "pending", createdAt: 0, ...(effect ? { effect } : {}),
});

function setup(gateOpens: boolean) {
  const openAccessoryGateIfNeeded = vi.fn(() => gateOpens);
  renderHook(() => useDurableScans({
    orgId: "o1", userId: "u1", projectId: "p1", versionId: "v1", lineItems: [kitLine],
    gates: { verifiedKitItems: new Set<string>(), setKitConfirm: vi.fn() } as never,
    scanFeedback: { play: vi.fn() } as never, openAccessoryGateIfNeeded, returnCheck: { condition: "GOOD", notes: "" },
  }));
  return { openAccessoryGateIfNeeded };
}

describe("scan-deploy of a kit", () => {
  beforeEach(() => { mutation.mockClear(); processor = null; });

  it("unpacked extras open the gate for the kit line and nothing commits", async () => {
    const { openAccessoryGateIfNeeded } = setup(true);
    await expect(processor!(entry(), () => {}, () => {})).rejects.toBeInstanceOf(ReviewScanError);
    expect(openAccessoryGateIfNeeded).toHaveBeenCalledWith([{ lineItemId: "kl1" }], "op1");
    expect(mutation).not.toHaveBeenCalled();
  });

  it("a kit with nothing to decide commits straight through", async () => {
    setup(false);
    await processor!(entry(), () => {}, () => {});
    expect(mutation).toHaveBeenCalledTimes(1);
  });

  it("a reviewed kit scan commits its decision without reopening the gate", async () => {
    const { openAccessoryGateIfNeeded } = setup(true);
    const effect = { kitId: "k1", lineItemId: "kl1", accessoryDecision: "override" as const, skippedAccessories: [{ accessoryLineItemId: "x2", tier: "DEFAULT" as const, reason: "r" }] };
    await processor!(entry(effect), () => {}, () => {});
    expect(openAccessoryGateIfNeeded).not.toHaveBeenCalled();
    expect(mutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ effect }));
  });
});
