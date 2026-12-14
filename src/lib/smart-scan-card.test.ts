import { describe, it, expect } from "vitest";
import { pickDone, progressWords, smartCard, type SmartScanResult } from "./smart-scan-card";

const base: SmartScanResult = {
  identity: { tag: "AURA-04", name: "Martin MAC Aura XB", kind: "asset", place: "Warehouse A / B2" },
  verdict: { kind: "unknown" },
  progress: { packed: 13, total: 22, out: 0, back: 0, cases: 4, toPickLines: 3 },
  nextUp: [], pickList: [], short: null, truncated: false,
};
const withVerdict = (verdict: SmartScanResult["verdict"]): SmartScanResult => ({ ...base, verdict });

describe("smart scanner words", () => {
  it("a packed unit names its case and closes the line when it is the last one", () => {
    const c = smartCard(withVerdict({ kind: "already", state: "packed", lineItemId: "l", lineName: "MAC Aura XB", caseLabel: "LX-02", done: 4, of: 4 }), "2341");
    expect(c).toEqual({
      tone: "success", kicker: "Packed", headline: "AURA-04 · Martin MAC Aura XB",
      detail: "Into case LX-02. That's 4 of 4 MAC Aura XB, so the line is done.",
    });
  });

  it("not on this job says what the job asks for", () => {
    const c = smartCard(withVerdict({ kind: "not_on_job", reason: "model", asks: "MAC Aura XB", suggestion: null }), "2341");
    expect(c?.detail).toBe("#2341 asks for MAC Aura XB, not Martin MAC Aura XB.");
    expect(c?.tone).toBe("warning");
  });

  it("blocked is red with the server's own sentence", () => {
    const c = smartCard(withVerdict({ kind: "blocked", block: { kind: "maintenance", detail: null }, words: "In maintenance. It stays off the job.", wanted: true, swaps: [] }), null);
    expect(c).toMatchObject({ tone: "error", kicker: "Can't go out", detail: "In maintenance. It stays off the job." });
  });

  it("no scan yet is the Ready state (no card)", () => {
    expect(smartCard({ ...base, identity: null }, null)).toBeNull();
  });

  it("progress counts what left as packed; Done needs gear and nothing left to pick", () => {
    expect(progressWords({ ...base.progress, packed: 10, out: 4 }, "pick").text).toBe("14 of 22 packed");
    expect(progressWords({ ...base.progress, out: 5, back: 1 }, "loadout").text).toBe("6 of 22 out");
    expect(pickDone(base, "pick")).toBe(false);
    expect(pickDone({ ...base, progress: { ...base.progress, toPickLines: 0 } }, "pick")).toBe(true);
    expect(pickDone({ ...base, progress: { ...base.progress, total: 0, toPickLines: 0 } }, "pick")).toBe(false);
  });
});
