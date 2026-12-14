import { describe, it, expect } from "vitest";
import { planRepackScan } from "./warehouse-repack-scan";
import type { LineItem } from "@/components/warehouse/warehouse-types";

type Unit = NonNullable<LineItem["units"]>[number];
const unit = (id: string, over: Partial<Unit> = {}): Unit => ({
  id, ordinal: 1, assetId: null, bulkAssetId: null, quantity: 1, status: "CONFIRMED", prepStatus: "PACKED",
  containerId: null, asset: null, bulkAsset: null, ...over,
});
const serial = (id: string, tag: string, over: Partial<Unit> = {}) => unit(id, { assetId: `a-${tag}`, asset: { id: `a-${tag}`, assetTag: tag }, ...over });
const line = (id: string, over: Partial<LineItem> = {}): LineItem => ({
  id, type: "EQUIPMENT", status: "CONFIRMED", quantity: 1, checkedOutQuantity: 0, returnedQuantity: 0, description: null,
  modelId: "m", assetId: null, bulkAssetId: null, kitId: null, isKitChild: false, parentLineItemId: null,
  model: { name: "Aura" }, asset: null, bulkAsset: null, kit: null, prepStatus: "PACKED", prepContainer: null,
  isContainerLineItem: false, isCustomItem: false, subHireId: null, supplier: null, ...over,
});
const labels: Record<string, string> = { c1: "LX-04", c2: "LX-02" };
const labelOf = (id: string) => labels[id] ?? "?";

describe("planRepackScan", () => {
  it("moves a loose serial unit with the accessories that travel with it, not a relocated one", () => {
    const lines = [line("L1", {
      units: [serial("u1", "AURA-06")],
      childLineItems: [line("A1", {
        isKitChild: true, childKind: "ACCESSORY", parentLineItemId: "L1", model: { name: "Clamp" },
        units: [unit("acc1", { parentUnitAssetId: "a-AURA-06" }), unit("acc2", { parentUnitAssetId: "a-AURA-06", containerId: "c2" })],
      })],
    })];
    expect(planRepackScan("AURA-06", lines, "c1", labelOf)).toEqual({ kind: "move", unitIds: ["u1", "acc1"], name: "AURA-06 · Aura" });
  });

  it("asks before taking gear out of another case, and says when it is already there", () => {
    const lines = [line("L1", { units: [serial("u1", "AURA-06", { containerId: "c2" })] })];
    expect(planRepackScan("AURA-06", lines, "c1", labelOf)).toMatchObject({ kind: "ask", unitIds: ["u1"], from: "LX-02" });
    expect(planRepackScan("AURA-06", lines, null, labelOf)).toMatchObject({ kind: "ask", from: "LX-02" });
    expect(planRepackScan("AURA-06", lines, "c2", labelOf)).toEqual({ kind: "here", name: "AURA-06 · Aura" });
  });

  it("a kit moves whole; a member's own tag refuses", () => {
    const lines = [line("K", {
      kitId: "k1", kit: { id: "k1", assetTag: "KIT-7", name: "Foh rig" }, units: [unit("ku")],
      childLineItems: [line("M", { isKitChild: true, childKind: "KIT", parentLineItemId: "K", units: [serial("mu", "MEM-1")] })],
    })];
    expect(planRepackScan("KIT-7", lines, "c1", labelOf)).toEqual({ kind: "move", unitIds: ["ku", "mu"], name: "KIT-7 · Foh rig" });
    expect(planRepackScan("MEM-1", lines, "c1", labelOf)).toMatchObject({ kind: "refuse", text: expect.stringContaining("Scan the kit") });
  });

  it("a bulk bin moves its prepped units not already in the target", () => {
    const bin = (id: string, containerId: string | null) => unit(id, { bulkAssetId: "b1", bulkAsset: { id: "b1", assetTag: "BIN-3" }, containerId });
    const lines = [line("B", { units: [bin("b-1", null), bin("b-2", "c1"), bin("b-3", null)] })];
    expect(planRepackScan("BIN-3", lines, "c1", labelOf)).toMatchObject({ kind: "move", unitIds: ["b-1", "b-2", "b-3"] });
  });

  it("refuses gear that isn't prepped, is out, or isn't on the job", () => {
    const lines = [line("L1", { units: [serial("u1", "P-1", { prepStatus: null }), serial("u2", "O-1", { status: "CHECKED_OUT" })] })];
    expect(planRepackScan("P-1", lines, "c1", labelOf)).toMatchObject({ kind: "refuse", text: expect.stringContaining("isn't prepped") });
    expect(planRepackScan("O-1", lines, "c1", labelOf)).toMatchObject({ kind: "refuse", text: expect.stringContaining("is out") });
    expect(planRepackScan("NOPE", lines, "c1", labelOf)).toEqual({ kind: "refuse", tone: "warning", text: "NOPE isn't prepped on this job" });
  });

  it("matches a UPC tag in either form", () => {
    const lines = [line("L1", { units: [serial("u1", "036000291452")] })];
    expect(planRepackScan("0036000291452", lines, "c1", labelOf)).toMatchObject({ kind: "move", unitIds: ["u1"] });
  });
});
