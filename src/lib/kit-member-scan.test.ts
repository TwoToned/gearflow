import { describe, expect, it } from "vitest";
import { kitMemberScan, type KitMemberScanLine } from "./kit-member-scan";

const asset = { id: "a1", modelId: "m1", kitId: "k1", assetTag: "A-1" };
const loose = (o: Partial<KitMemberScanLine> = {}): KitMemberScanLine => ({ id: "L1", modelId: "m1", quantity: 2, assignedQuantity: 0, ...o });
const base = { asset, kitTag: "K-0042", kitOnJob: false, lines: [loose()], unitsForAsset: [], stage: "pick" as const };

describe("kitMemberScan", () => {
  it("kit on this job: member scan verifies, not borrow", () => {
    expect(kitMemberScan({ ...base, kitOnJob: true })).toEqual({ kind: "verifyKitMember" });
  });
  it("pick + loose same-model line with room: borrow", () => {
    expect(kitMemberScan(base)).toEqual({ kind: "borrow", lineItemId: "L1" });
  });
  it("pick + no matching line: refuse with kit tag", () => {
    expect(kitMemberScan({ ...base, lines: [] })).toEqual({ kind: "refuse", text: "This asset is in a kit (K-0042) not on this job." });
  });
  it("kit on this job but member borrowed elsewhere: refuse naming the job", () => {
    const r = kitMemberScan({ ...base, kitOnJob: true, unitsForAsset: [{ lineItemId: "X", status: "CONFIRMED", prepStatus: "PACKED", projectNumber: 2360 }] });
    expect(r).toEqual({ kind: "refuse", text: "A-1 is on job #2360" });
  });
  it("pick + matching loose line but borrowed onto another job: refuse naming the job, no borrow", () => {
    const r = kitMemberScan({ ...base, unitsForAsset: [{ lineItemId: "X", status: "CONFIRMED", prepStatus: "PACKED", projectNumber: 2360 }] });
    expect(r).toEqual({ kind: "refuse", text: "A-1 is on job #2360" });
  });
  it("line full: refuse", () => {
    expect(kitMemberScan({ ...base, lines: [loose({ assignedQuantity: 2 })] }).kind).toBe("refuse");
  });
  it("already borrowed onto this job: loose at prepped, out and returned", () => {
    for (const stage of ["prepped", "out", "returned"] as const) {
      const r = kitMemberScan({ ...base, stage, unitsForAsset: [{ lineItemId: "L1", status: "RETURNED", prepStatus: "PACKED" }] });
      expect(r).toEqual({ kind: "loose", lineItemId: "L1" });
    }
  });
  it("different model loose line: refuse", () => {
    expect(kitMemberScan({ ...base, lines: [loose({ modelId: "m2" })] }).kind).toBe("refuse");
  });
  it("a kit child or cancelled line never takes a borrow; later stages never start one", () => {
    expect(kitMemberScan({ ...base, lines: [loose({ isKitChild: true }), loose({ id: "L2", status: "CANCELLED" })] }).kind).toBe("refuse");
    expect(kitMemberScan({ ...base, stage: "prepped" }).kind).toBe("refuse");
  });
});
