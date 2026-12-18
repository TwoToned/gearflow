import { describe, it, expect } from "vitest";
import { checkOfflineScan, offlineScanScope } from "./scan";
import type { OfflineJob } from "./jobs";

const job: OfflineJob = {
  id: "p1", name: "Hamlet", projectNumber: "P-1", status: "CONFIRMED", clientName: null, start: null, end: null,
  liveVersionId: "v1", syncedAt: 0,
  lines: [
    { id: "l1", name: "SM58", quantity: 2, status: "PENDING", prepStatus: null, isKitChild: false, parentLineItemId: null, kitId: null, tag: null,
      units: [{ tag: "MIC-001", status: "PENDING", prepStatus: null }] },
    { id: "k1", name: "Rack", quantity: 1, status: "PENDING", prepStatus: null, isKitChild: false, parentLineItemId: null, kitId: "kit1", tag: "KIT-1", units: [] },
    { id: "k1c", name: "Amp", quantity: 1, status: "PENDING", prepStatus: null, isKitChild: true, parentLineItemId: "k1", kitId: "kit1", tag: "AMP-9", units: [] },
  ],
};

describe("offline scan check", () => {
  it("accepts a tag on the job", () => {
    const r = checkOfflineScan(job, "mic-001", "deploy");
    expect(r.ok && r.line.id).toBe("l1");
  });

  it("refuses a tag that isn't on the job, and an empty scan", () => {
    expect(checkOfflineScan(job, "NOPE", "deploy")).toEqual({ ok: false, message: "NOPE isn't on this job." });
    expect(checkOfflineScan(job, "  ", "deploy").ok).toBe(false);
  });

  it("asks for the kit's barcode for a kit member on check out and check in", () => {
    expect(checkOfflineScan(job, "AMP-9", "return").ok).toBe(false);
    expect(checkOfflineScan(job, "KIT-1", "return").ok).toBe(true);
  });

  it("refuses a job with no live version", () => {
    expect(checkOfflineScan({ ...job, liveVersionId: null }, "MIC-001", "deploy").ok).toBe(false);
  });

  it("builds the scan scope from the device copy", () => {
    expect(offlineScanScope("u1:o1", job)).toEqual({ orgId: "o1", userId: "u1", projectId: "p1", expectedVersionId: "v1" });
  });
});
