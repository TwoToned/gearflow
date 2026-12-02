import { describe, expect, it } from "vitest";

import {
  inSegment, matchesFilters, modelHealth, modelStock, modelTabItems, rateWords, resolveAssetSort, resolveModelTab, sortAssets, stockLead, stockLine,
  type ModelAssetRow,
} from "./model-record";

const NOW = Date.UTC(2026, 10, 30);
const DAY = 86_400_000;
const a = (id: string, o: Partial<ModelAssetRow> = {}): ModelAssetRow => ({ id, assetTag: id, status: "AVAILABLE", condition: "GOOD", ...o });

describe("model tabs", () => {
  it("falls back to overview for the old details tab and unknown keys", () => {
    expect(resolveModelTab("details")).toBe("overview");
    expect(resolveModelTab("roi")).toBe("roi");
    expect(resolveModelTab(null)).toBe("overview");
  });
  it("puts counts in the count slot and drops zero", () => {
    const items = modelTabItems({ assets: 12, checks: 0, documents: 2, photos: 3 });
    expect(items.map((i) => i.value)).toEqual(["overview", "assets", "checks", "documents", "photos", "roi"]);
    expect(items.find((i) => i.value === "assets")?.count).toBe(12);
    expect(items.find((i) => i.value === "checks")?.count).toBeUndefined();
  });
});

describe("modelStock", () => {
  it("counts serialised units, leaving retired out", () => {
    const s = modelStock("SERIALIZED", [{ status: "AVAILABLE" }, { status: "CHECKED_OUT" }, { status: "IN_MAINTENANCE" }, { status: "RESERVED" }, { status: "RETIRED" }], []);
    expect(s).toEqual({ owned: 4, out: 1, inService: 1, free: 1, reserved: 1 });
    expect(stockLine(s, "Out")).toBe("4 owned · 1 out · 1 in service");
    expect(stockLead(s)).toBe("1 free · 1 reserved");
  });
  it("derives bulk out from total minus available", () => {
    expect(modelStock("BULK", [], [{ totalQuantity: 10, availableQuantity: 7 }])).toMatchObject({ owned: 10, out: 3, free: 7 });
  });
});

describe("rateWords", () => {
  it("omits blank rates", () => {
    expect(rateWords({ dailyRate: 85, weeklyRate: null }, (n) => `$${n}`)).toEqual(["$85/day"]);
  });
});

describe("asset segments, filters and sort", () => {
  it("segments the rows", () => {
    const extras = { due: { nextDue: NOW - DAY } };
    expect(inSegment(a("r", { status: "RETIRED" }), "all", undefined, NOW)).toBe(false);
    expect(inSegment(a("r", { status: "RETIRED" }), "retired", undefined, NOW)).toBe(true);
    expect(inSegment(a("due"), "due", extras.due, NOW)).toBe(true);
    expect(inSegment(a("x", { condition: "DAMAGED" }), "attention", undefined, NOW)).toBe(true);
    expect(inSegment(a("o", { status: "RESERVED" }), "on-jobs", undefined, NOW)).toBe(true);
  });
  it("filters by search, location and condition", () => {
    const row = a("AURA-1", { serialNumber: "SN9", location: { name: "Warehouse A" } });
    expect(matchesFilters(row, { q: "sn9", location: [], condition: [] })).toBe(true);
    expect(matchesFilters(row, { q: "", location: ["Warehouse B"], condition: [] })).toBe(false);
    expect(matchesFilters(row, { q: "", location: [], condition: ["POOR"] })).toBe(false);
  });
  it("sorts by an allow-listed key only, blanks last, numerically on tags", () => {
    expect(resolveAssetSort("purchasePrice")).toBe("assetTag");
    const rows = [a("AURA-10"), a("AURA-2")];
    expect(sortAssets(rows, "assetTag", "asc", {}).map((r) => r.id)).toEqual(["AURA-2", "AURA-10"]);
    const due = sortAssets(rows, "nextDue", "desc", { "AURA-2": { nextDue: 5 } });
    expect(due.map((r) => r.id)).toEqual(["AURA-2", "AURA-10"]);
  });
});

describe("modelHealth", () => {
  it("lists in-service units, overdue T&T and high failure rates, at most three", () => {
    const rows = modelHealth(
      [a("A1", { status: "IN_MAINTENANCE" }), a("A2"), a("A3")],
      { A2: { nextDue: NOW - DAY } },
      [{ label: "Lens clean", pct: 40 }, { label: "Fan", pct: 5 }],
      NOW,
    );
    expect(rows.map((r) => r.key)).toEqual(["svc-A1", "tt", "fail-Lens clean"]);
    expect(rows[1].text).toContain("A2");
  });
  it("is empty when nothing needs a look", () => {
    expect(modelHealth([a("A1")], {}, [], NOW)).toEqual([]);
  });
});
