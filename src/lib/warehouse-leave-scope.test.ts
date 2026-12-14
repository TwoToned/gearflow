import { describe, expect, it } from "vitest";
import { gateRowAccessoryId, sameModelLeaveTargets } from "./warehouse-leave-scope";

const acc = (id: string, bulkAssetId: string | null, over: Partial<{ status: string; prepStatus: string | null }> = {}) => ({
  id, childKind: "ACCESSORY", bulkAssetId, status: over.status ?? "CONFIRMED", prepStatus: over.prepStatus ?? null,
});
const line = (id: string, modelId: string | null, children: ReturnType<typeof acc>[], over: Partial<{ kitId: string; isKitChild: boolean }> = {}) => ({
  id, modelId, childLineItems: children, ...over,
});

const lines = [
  line("p1", "spk", [acc("p1-psu", "psu"), acc("p1-free", null)]),
  line("p2", "spk", [acc("p2-psu", "psu")]),
  line("p3", "spk", [acc("p3-psu", "psu", { prepStatus: "PACKED" })]), // already packed: can't be skipped
  line("p4", "spk", [acc("p4-psu", "psu", { status: "CHECKED_OUT" })]),
  line("p5", "amp", [acc("p5-psu", "psu")]), // another model
  line("k1", "spk", [acc("k1-psu", "psu")], { kitId: "kit" }), // a kit line: the kit plan decides
  line("p6", "spk", [acc("p6-psu", "psu")]),
];

describe("sameModelLeaveTargets", () => {
  it("names the other lines of the model whose same accessory is still to pick", () => {
    expect(sameModelLeaveTargets(lines, "p1", "p1-psu")).toEqual([
      { lineId: "p2", accessoryId: "psu" }, { lineId: "p6", accessoryId: "psu" },
    ]);
  });
  it("leaves out lines the gate itself decides", () => {
    expect(sameModelLeaveTargets(lines, "p1", "p1-psu", new Set(["p6"]))).toEqual([{ lineId: "p2", accessoryId: "psu" }]);
  });
  it("a free-text accessory can't be skipped on the plan", () => {
    expect(gateRowAccessoryId(lines, "p1", "p1-free")).toBeNull();
    expect(sameModelLeaveTargets(lines, "p1", "p1-free")).toEqual([]);
  });
});
