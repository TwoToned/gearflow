import { describe, expect, it } from "vitest";
import { countOps, emptyCount, groupByBin, tally, type CountUnit, type SeenUnit } from "./location-count";

const u = (id: string, binId: string | null = null, binName: string | null = null): CountUnit => ({ id, tag: id.toUpperCase(), name: "Aura", binId, binName });
const seen = (id: string, recordedIn: string | null = "Warehouse B"): SeenUnit => ({ ...u(id), recordedIn });
const start = () => emptyCount([u("a1"), u("a2"), u("a3", "b2", "B2")]);

describe("tally", () => {
  it("nothing seen: everything expected is missing", () => {
    const r = tally(start());
    expect(r.missing.map((m) => m.id)).toEqual(["a1", "a2", "a3"]);
    expect(r.found).toEqual([]);
    expect(r.unexpected).toEqual([]);
    expect([r.seen, r.total]).toEqual([0, 3]);
  });

  it("a tick or a scan of an expected unit finds it", () => {
    let s = countOps.toggleTick(start(), "a1");
    s = countOps.scan(s, seen("a2"));
    const r = tally(s);
    expect(r.found.map((f) => f.id)).toEqual(["a1", "a2"]);
    expect(r.missing.map((m) => m.id)).toEqual(["a3"]);
    expect(r.unexpected).toEqual([]);
    expect(r.seen).toBe(2);
  });

  it("a scanned unit that is not expected is Unexpected, with where it is recorded", () => {
    const r = tally(countOps.scan(start(), seen("zz", "Warehouse B / C3")));
    expect(r.unexpected.map((x) => [x.id, x.recordedIn])).toEqual([["zz", "Warehouse B / C3"]]);
    expect(r.seen).toBe(0);
  });

  it("Move here makes an unexpected unit found; its Undo puts it back", () => {
    let s = countOps.scan(start(), seen("zz"));
    s = countOps.moved(s, seen("zz"));
    expect(tally(s).unexpected).toEqual([]);
    expect(tally(s).found.map((f) => f.id)).toEqual(["zz"]);
    s = countOps.unmoved(s, "zz");
    expect(tally(s).unexpected.map((x) => x.id)).toEqual(["zz"]);
    expect(tally(s).found).toEqual([]);
  });

  it("Report missing takes a unit out of Missing; its Undo puts it back", () => {
    let s = countOps.reported(start(), "a2");
    expect(tally(s).missing.map((m) => m.id)).toEqual(["a1", "a3"]);
    expect(tally(s).reported).toBe(1);
    s = countOps.unreported(s, "a2");
    expect(tally(s).missing.map((m) => m.id)).toEqual(["a1", "a2", "a3"]);
  });

  it("a unit reported and then seen is found, not double counted", () => {
    const s = countOps.toggleTick(countOps.reported(start(), "a1"), "a1");
    const r = tally(s);
    expect(r.found.map((f) => f.id)).toEqual(["a1"]);
    expect(r.reported).toBe(0);
  });

  it("untick puts a unit back to missing; tickAll ticks the lot", () => {
    let s = countOps.toggleTick(countOps.toggleTick(start(), "a1"), "a1");
    expect(tally(s).missing).toHaveLength(3);
    s = countOps.tickAll(s, ["a1", "a2", "a3"]);
    expect(tally(s).missing).toHaveLength(0);
  });
});

describe("groupByBin", () => {
  it("puts the place's own units first, then bins by name", () => {
    const g = groupByBin([u("a1", "b9", "Z9"), u("a2"), u("a3", "b2", "B2"), u("a4")]);
    expect(g.map((x) => [x.binName, x.units.map((m) => m.id)])).toEqual([[null, ["a2", "a4"]], ["B2", ["a3"]], ["Z9", ["a1"]]]);
  });
});
