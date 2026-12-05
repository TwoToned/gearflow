import { describe, expect, it } from "vitest";
import { defaultListState } from "@/lib/list-url-state";
import { KITS_SPEC, KIT_COLUMNS, completeCell, kitFlags, kitRowOf, kitSegments, kitStatus, kitsQueryArgs, type KitSource } from "./kits";
import { LOCATIONS_SPEC, LOCATION_COLUMNS, capacityText, lastMovementLabel, locationRowOf, locationSegments, locationsQueryArgs, type LocationSource } from "./locations";

const kit = (over: Partial<KitSource> = {}): KitSource => ({
  id: "k1",
  assetTag: "K-0042",
  name: "Shure ULXD4Q",
  itemCount: 5,
  state: { key: "AVAILABLE", missing: [], booking: null, reportedMissing: false },
  ...over,
});

describe("kits list view", () => {
  it("the strip is the six words with counts (In maintenance and Retired stay reachable); the default query has no segment", () => {
    expect(kitSegments({ all: 4, missing: 1 }).map((s) => [s.key, s.label, s.count])).toEqual([
      ["all", "All", 4],
      ["complete", "Complete", undefined],
      ["missing", "Missing items", 1],
      ["onjob", "On a job", undefined],
      ["maintenance", "In maintenance", undefined],
      ["retired", "Retired", undefined],
    ]);
    expect(kitsQueryArgs(defaultListState(KITS_SPEC), 5)).toMatchObject({ segment: undefined, now: 5, sortBy: "assetTag" });
  });

  it("cost-bearing Value is opt-in; items, complete, on job and location are default", () => {
    expect(KIT_COLUMNS.filter((c) => c.optional).map((c) => c.id)).toEqual(["value", "condition", "tags"]);
  });

  it("a missing item is a red flag and the status word, derived", () => {
    const k = kit({ state: { key: "INCOMPLETE", missing: [{ label: "PA805", why: "lost" }, { label: "X", why: "short" }], booking: null, reportedMissing: false } });
    expect(kitFlags(k)).toEqual([{ label: "2 items missing", tone: "error" }]);
    expect(kitStatus(k)).toMatchObject({ label: "Incomplete", intent: "error" });
    expect(kitStatus(kit())).toMatchObject({ label: "Available", intent: "success" });
    expect(kitFlags(kit({ state: { key: "INCOMPLETE", missing: [], booking: null, reportedMissing: true } }))).toEqual([{ label: "Reported missing", tone: "error" }]);
    expect(kitStatus(kit({ state: null }))).toMatchObject({ label: "—" });
    expect(kitStatus(kit({ state: { key: "CHECKED_OUT", missing: [], booking: null, reportedMissing: false } }))).toMatchObject({ label: "Out", intent: "primary" });
  });

  it("the Complete cell is red with the first missing item named, green when complete, absent when unknown", () => {
    const inc = kit({ state: { key: "INCOMPLETE", missing: [{ label: "PA805", why: "lost" }, { label: "X", why: "short" }], booking: null, reportedMissing: false } });
    expect(completeCell(inc.state)).toEqual({ label: "Missing 2", tone: "error", second: "PA805" });
    expect(completeCell(kit().state)).toEqual({ label: "Complete", tone: "success" });
    expect(completeCell(null)).toBeUndefined();
    expect(kitRowOf(kit()).subtitle).toBe("Shure ULXD4Q · 5 items");
  });

  it("a borrow-only kit prints the borrow words in the flag, the Complete cell and the row's complete fact", () => {
    const state = { key: "INCOMPLETE", missing: [{ label: "A-1", why: "borrowed", job: { projectNumber: "2360" } }], booking: null, reportedMissing: false };
    const k = kit({ state });
    expect(kitFlags(k)).toEqual([{ label: "1 on job #2360", tone: "warning" }]);
    expect(completeCell(k.state)).toMatchObject({ label: "1 on job #2360" });
    expect(kitRowOf(k).facts.complete).toEqual({ kind: "text", label: "1 on job #2360" });
    const lost = kit({ state: { ...state, missing: [...state.missing, { label: "L", why: "lost" }] } });
    expect(kitRowOf(lost).facts.complete).toEqual({ kind: "text", label: "Missing" });
  });

  it("a blank price stays blank; no job prints a dash", () => {
    const row = kitRowOf(kit());
    expect(row.facts.value).toEqual({ kind: "money", amount: null });
    expect(row.facts.onJob).toEqual({ kind: "text", label: "—" });
    expect(row.href).toBe("/kits/k1");
  });
});

const loc = (over: Partial<LocationSource> = {}): LocationSource => ({
  id: "w",
  name: "Warehouse A",
  type: "WAREHOUSE",
  address: null,
  tags: [],
  parentName: null,
  stored: 412,
  binCount: 11,
  capacity: 600,
  fill: 69,
  lastMovement: null,
  labelState: "not-printed",
  ...over,
});

describe("locations list view", () => {
  it("capacity reads `412 / 600 · 69%`, and `not set` without one", () => {
    expect(capacityText(loc())).toBe("412 / 600 · 69%");
    expect(capacityText(loc({ capacity: null, fill: null }))).toBe("not set");
  });

  it("last movement reads Today with the time, a day-month this year, and the year otherwise", () => {
    const now = new Date(2026, 10, 30, 15, 0).getTime();
    expect(lastMovementLabel(new Date(2026, 10, 30, 9, 0).getTime(), now)).toBe("Today 09:00");
    expect(lastMovementLabel(new Date(2026, 10, 4, 9, 0).getTime(), now)).toBe("4 Nov");
    expect(lastMovementLabel(new Date(2025, 10, 4, 9, 0).getTime(), now)).toBe("4 Nov 2025");
    expect(lastMovementLabel(null, now)).toBe("—");
  });

  it("the Parent word maps to parentIdIn", () => {
    expect(locationsQueryArgs({ ...defaultListState(LOCATIONS_SPEC), filters: { parent: ["w"] } }).parentIdIn).toEqual(["w"]);
  });

  it("an absent last movement prints a dash, never a guess", () => {
    expect(locationRowOf(loc()).facts.lastMovement).toEqual({ kind: "text", label: "—" });
    expect((locationRowOf(loc({ lastMovement: 1_700_000_000_000 })).facts.lastMovement as { label: string }).label).not.toBe("—");
  });

  it("the strip and URL args: Sites and unknown types", () => {
    expect(locationSegments({ sites: 2 }).map((s) => s.label)).toEqual(["All", "Warehouses", "Vehicles", "Sites", "Empty"]);
    const s = { ...defaultListState(LOCATIONS_SPEC), seg: "sites", filters: { type: ["VENUE", "NOPE"] } };
    expect(locationsQueryArgs(s)).toMatchObject({ segment: "sites", typeIn: ["VENUE"] });
    expect(locationsQueryArgs(defaultListState(LOCATIONS_SPEC)).typeIn).toBeUndefined();
  });

  it("Address and Tags are opt-in; Last movement is a default column", () => {
    expect(LOCATION_COLUMNS.filter((c) => c.optional).map((c) => c.id)).toEqual(["address", "tags"]);
    expect(LOCATION_COLUMNS.map((c) => c.id)).toContain("lastMovement");
  });

  it("the subtitle reads type, parent and bins", () => {
    expect(locationRowOf(loc({ parentName: "Depot" })).subtitle).toBe("Warehouse · in Depot · 11 bins");
  });
});
