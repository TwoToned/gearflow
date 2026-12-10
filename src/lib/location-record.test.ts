import { describe, expect, it } from "vitest";

import { contentsList, contentsOf, locationHeadline, locationHealth, locationStatusWord, locationTabItems, resolveLocationTab } from "./location-record";

const base = { address: "14 Industry Rd", isBin: false, stored: 5, labelState: "printed" as const, fill: 40, children: [{ id: "0", name: "B0", fill: 40, labelState: "printed" as const }], kits: [] };

describe("tabs", () => {
  it("a bin has no Bins or Jobs tab, and an unknown tab falls back to Overview", () => {
    expect(locationTabItems(true, {}).map((t) => t.value)).toEqual(["overview", "contents", "history", "files"]);
    expect(resolveLocationTab("bins", true)).toBe("overview");
    expect(resolveLocationTab("bins", false)).toBe("bins");
    expect(resolveLocationTab(null, false)).toBe("overview");
  });
  it("omits a zero count", () => {
    const items = locationTabItems(false, { contents: 4, bins: 0 });
    expect(items.find((t) => t.value === "contents")?.count).toBe(4);
    expect(items.find((t) => t.value === "bins")?.count).toBeUndefined();
  });
});

describe("status word", () => {
  it("prints percent full, amber from 85, and never guesses a fill", () => {
    expect(locationStatusWord(69, 10)).toEqual({ label: "69% full", intent: "success" });
    expect(locationStatusWord(85, 10).intent).toBe("warning");
    expect(locationStatusWord(null, 1)).toEqual({ label: "1 asset", intent: "neutral" });
  });
});

describe("health", () => {
  it("an unchecked stocktake is unknown and keeps it from All tidy", () => {
    const rows = locationHealth(base);
    expect(rows.find((r) => r.key === "count")?.tone).toBe("unknown");
    expect(locationHeadline(rows).head).toBe("Nearly tidy");
    expect(locationHeadline(rows).lead).toBe("2 of 3 checks clear");
  });
  it("names unprinted bins, full bins and incomplete kits, worst first", () => {
    const rows = locationHealth({
      ...base,
      children: [{ id: "1", name: "B1", fill: 90, labelState: "not-printed" }, { id: "2", name: "B2", fill: 10, labelState: "printed" }],
      kits: [{ assetTag: "K-1", status: "INCOMPLETE" }, { assetTag: "K-2", status: "AVAILABLE" }],
    });
    expect(rows.map((r) => r.key)).toEqual(["count", "labels", "kits", "full-B1", "capacity", "address"]);
    expect(rows[1].title).toBe("1 bin with no printed label");
  });
  it("an empty place with no bins has no stocktake or capacity row: just the address, All tidy", () => {
    const rows = locationHealth({ ...base, stored: 0, children: [], fill: null });
    expect(rows.map((r) => r.key)).toEqual(["address"]);
    expect(locationHeadline(rows).head).toBe("All tidy");
  });
});

describe("contents", () => {
  const items = contentsOf({
    assets: [{ id: "a", assetTag: "B-2", status: "AVAILABLE", model: { name: "Par" } }],
    bulkAssets: [{ id: "b", assetTag: "A-9", status: "ACTIVE", model: { name: "Cable" } }],
    kits: [{ id: "k", assetTag: "K-1", name: "Mic case", status: "AVAILABLE" }],
  });
  it("filters by segment and search, in tag order", () => {
    expect(contentsList(items, "all", "").map((i) => i.assetTag)).toEqual(["A-9", "B-2", "K-1"]);
    expect(contentsList(items, "kit", "").map((i) => i.id)).toEqual(["k"]);
    expect(contentsList(items, "all", "mic").map((i) => i.id)).toEqual(["k"]);
  });
});
