import { describe, expect, it } from "vitest";

import { inKitSegment, kitHeadline, kitHealth, kitMembers, kitStatusWord, kitTabItems, resolveKitTab, type KitStateInput } from "./kit-record";

const state = (over: Partial<KitStateInput> = {}): KitStateInput => ({ key: "AVAILABLE", missing: [], booking: null, reportedMissing: false, ...over });

describe("tabs and status", () => {
  it("has Contents · Checks · History · Files and falls back to Overview", () => {
    expect(kitTabItems({ contents: 3 }).map((t) => t.value)).toEqual(["overview", "contents", "checks", "history", "files"]);
    expect(resolveKitTab("notes")).toBe("overview");
    expect(resolveKitTab("checks")).toBe("checks");
  });
  it("prints the derived state, not the stored status", () => {
    expect(kitStatusWord(state({ key: "INCOMPLETE" }), "AVAILABLE").label).toBe("Incomplete");
    expect(kitStatusWord(null, "CHECKED_OUT").label).toBe("Out");
    expect(kitStatusWord(state({ key: "RETIRED" }), "RETIRED").outline).toBe(true);
  });
});

describe("a borrowed member", () => {
  const job = (n: string) => ({ projectId: `p${n}`, projectNumber: n, projectName: "Gala" });
  const b = (id: string, n: string) => ({ kind: "asset" as const, id, label: `T-${id}`, why: "borrowed", job: job(n) });
  it("the word names the one job, or says other jobs", () => {
    expect(kitStatusWord(state({ key: "INCOMPLETE", missing: [b("a1", "2360")] }), "AVAILABLE").label).toBe("Incomplete · 1 on job #2360");
    expect(kitStatusWord(state({ key: "INCOMPLETE", missing: [b("a1", "2360"), b("a2", "2361")] }), "AVAILABLE").label).toBe("Incomplete · 2 on other jobs");
  });
  it("a kit that is also missing something keeps the plain word", () => {
    const lost = { kind: "asset" as const, id: "a3", label: "T-a3", why: "lost" };
    expect(kitStatusWord(state({ key: "INCOMPLETE", missing: [b("a1", "2360"), lost] }), "AVAILABLE").label).toBe("Incomplete");
  });
  it("kitMembers marks the member On job #n, not Missing", () => {
    const d = { serializedItems: [{ id: "r1", assetId: "a1", position: null, asset: { assetTag: "T-a1", model: null } }], bulkItems: [] };
    expect(kitMembers(d, state({ key: "INCOMPLETE", missing: [b("a1", "2360")] }))[0]).toMatchObject({ missing: false, onJob: "On job #2360" });
  });
  it("health: not a missing row, and the kit is not whole", () => {
    const rows = kitHealth({ state: state({ key: "INCOMPLETE", missing: [b("a1", "2360")] }), condition: "GOOD" });
    expect(rows.find((r) => r.key === "missing")).toBeUndefined();
    expect(rows.find((r) => r.key === "borrowed")).toMatchObject({ tone: "warn" });
    expect(rows.find((r) => r.key === "whole")).toBeUndefined();
  });
});

describe("health", () => {
  const missing = [{ kind: "asset" as const, id: "a1", label: "ULXD-02", why: "lost" }];
  it("a missing item on a booked kit blocks it", () => {
    const rows = kitHealth({ state: state({ key: "INCOMPLETE", missing, booking: { projectId: "p", projectNumber: "#2341", projectName: "x", start: 1 } }), condition: "GOOD" });
    expect(rows[0]).toMatchObject({ key: "missing", tone: "error", detail: "needed for #2341" });
    expect(kitHeadline(rows, false).head).toBe("Can't go out");
  });
  it("a missing item on an unbooked kit is Nearly ready; a clean kit is Ready to go", () => {
    expect(kitHeadline(kitHealth({ state: state({ key: "INCOMPLETE", missing }), condition: "GOOD" }), false).head).toBe("Nearly ready");
    const clean = kitHealth({ state: state(), condition: "GOOD" });
    expect(kitHeadline(clean, false)).toMatchObject({ head: "Ready to go", lead: "2 of 2 checks clear" });
  });
  it("a kit with no condition is unknown, never a pass; the reported-missing marker offers Mark complete", () => {
    expect(kitHealth({ state: state(), condition: null }).find((r) => r.key === "condition-unknown")?.tone).toBe("unknown");
    const r = kitHealth({ state: state({ key: "INCOMPLETE", reportedMissing: true }), condition: "GOOD" });
    expect(r[0].fix?.verb).toBe("markComplete");
  });
  it("a retired kit says so", () => {
    expect(kitHeadline([], true).head).toBe("Retired");
  });
});

describe("members", () => {
  const members = kitMembers(
    {
      serializedItems: [{ id: "r1", assetId: "a1", position: "top", asset: { assetTag: "ULXD-01", model: { name: "Rx" } } }, { id: "r2", assetId: "a2", position: null, asset: { assetTag: "ULXD-02", model: null } }],
      bulkItems: [{ id: "r3", quantity: 4, position: null, bulkAsset: { id: "b1", model: { name: "XLR" } } }],
    },
    state({ missing: [{ kind: "asset", id: "a2", label: "ULXD-02", why: "lost" }] }),
  );
  it("marks only the members the server names as missing", () => {
    expect(members.map((m) => m.missing)).toEqual([false, true, false]);
    expect(members.filter((m) => inKitSegment(m, "missing")).map((m) => m.tag)).toEqual(["ULXD-02"]);
    expect(members.filter((m) => inKitSegment(m, "bulk"))).toHaveLength(1);
  });
});
