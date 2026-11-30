import { describe, expect, it } from "vitest";

import { defaultListState, parseListState } from "@/lib/list-url-state";
import { ASSETS_SPEC, assetRowOf, assetSegments, assetsQueryArgs, conditionTone, groupOf, kindOf, nextDueView, serializedQueryArgs } from "./assets";

const parse = (qs: string) => parseListState(new URLSearchParams(qs), ASSETS_SPEC);
const NOW = 1_700_000_000_000;

describe("assets list config", () => {
  it("defaults to serialized, page size 25, tag order", () => {
    const s = defaultListState(ASSETS_SPEC);
    expect(kindOf(s)).toBe("serialized");
    expect(assetsQueryArgs(s)).toMatchObject({ page: 1, pageSize: 25, sortBy: "assetTag", sortOrder: "asc" });
    expect(serializedQueryArgs(s, NOW)).toEqual({ conditionIn: undefined, segment: undefined, now: undefined });
  });

  it("kind=bulk selects the bulk list and only All + Retired segments", () => {
    expect(kindOf(parse("kind=bulk"))).toBe("bulk");
    expect(assetSegments("bulk").map((s) => s.key)).toEqual(["all", "retired"]);
    expect(assetSegments("serialized").map((s) => s.key)).toContain("due");
  });

  it("the strip ends with the red exception then Retired, and prints the server's counts", () => {
    const segs = assetSegments("serialized", { all: 5, attention: 2, retired: 1 });
    expect(segs.map((s) => s.key)).toEqual(["all", "available", "on-jobs", "maintenance", "due", "attention", "retired"]);
    expect(segs.find((s) => s.key === "attention")).toMatchObject({ alert: true, count: 2 });
    expect(segs.find((s) => s.key === "retired")).toMatchObject({ count: 1 });
    expect(assetSegments("bulk", { all: 5 }).every((s) => s.count === undefined)).toBe(true);
  });

  it("a grouped table sorts by its group key", () => {
    expect(groupOf(parse("group=model"))).toBe("model");
    expect(assetsQueryArgs(parse("group=location&sort=status:desc"))).toMatchObject({ sortBy: "location", sortOrder: "asc" });
    expect(groupOf(parse("group=nope"))).toBeUndefined();
  });

  it("Next due is labelled and toned: muted, amber inside 30 days, red once past", () => {
    const day = 86_400_000;
    expect(nextDueView(NOW + 90 * day, NOW)).toMatchObject({ tone: "neutral" });
    expect(nextDueView(NOW + 10 * day, NOW)).toMatchObject({ tone: "warning" });
    expect(nextDueView(NOW - 5 * day, NOW)).toEqual({ label: "T&T 5d overdue", tone: "error" });
    expect(nextDueView(NOW + 90 * day, NOW).label.startsWith("T&T ")).toBe(true);
  });

  it("Poor reads amber and Damaged red; the rest are muted", () => {
    expect([conditionTone("POOR"), conditionTone("DAMAGED"), conditionTone("GOOD"), conditionTone(undefined)]).toEqual(["warning", "error", "neutral", "neutral"]);
  });

  it("maps filter words to the multi-value args and drops unknown statuses", () => {
    const args = assetsQueryArgs(parse("status=AVAILABLE,NOPE&loc=l1,l2&cat=c1&tag=a&model=m1"));
    expect(args).toMatchObject({ statusIn: ["AVAILABLE"], locationIdIn: ["l1", "l2"], categoryIdIn: ["c1"], tagsHasSome: ["a"], modelIdIn: ["m1"] });
  });

  it("only the T&T segments pass now", () => {
    expect(serializedQueryArgs(parse("seg=attention"), NOW)).toMatchObject({ segment: "attention", now: NOW });
    expect(serializedQueryArgs(parse("seg=available"), NOW).now).toBeUndefined();
  });

  it("maps a serialized row with On job and Next due, and a bulk row with quantities", () => {
    const a = { id: "a", assetTag: "AV-1", modelId: "m", status: "CHECKED_OUT", condition: "GOOD", model: { name: "Par", category: { name: "Lighting" } } };
    const row = assetRowOf(a, "serialized", { nextDue: NOW - 86_400_000, job: { id: "p", name: "Gig", number: "P-1", overdue: true } }, undefined, NOW);
    expect(row.facts.onJob).toEqual({ kind: "text", label: "#P-1 Gig" });
    expect(row.facts.nextDue).toEqual({ kind: "text", label: "T&T 1d overdue" });
    expect(row.flags).toEqual([{ label: "job overdue", tone: "error" }]);
    expect(row.subtitle).toBeUndefined();
    expect(row.href).toBe("/assets/registry/a");
    const bulk = assetRowOf({ ...a, totalQuantity: 10, availableQuantity: 4, status: "ACTIVE" }, "bulk", {});
    expect(bulk.facts.available).toEqual({ kind: "qty", value: 4 });
    expect(bulk.href).toBe("/assets/registry/a?type=bulk");
  });
});
