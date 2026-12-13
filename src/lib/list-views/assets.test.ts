import { describe, expect, it } from "vitest";

import { defaultListState, parseListState } from "@/lib/list-url-state";
import { ASSETS_SPEC, assetLabels, assetRowOf, assetSegments, assetsQueryArgs, assetsViewCsv, conditionTone, groupKeyOf, groupOf, kindOf, modelSecondLine, nearestDue, nextDueView, rowKindOf, shelfOf } from "./assets";

const parse = (qs: string) => parseListState(new URLSearchParams(qs), ASSETS_SPEC);
const NOW = 1_700_000_000_000;

describe("assets list config", () => {
  it("defaults to the mixed table (both kinds), page size 25, tag order", () => {
    const s = defaultListState(ASSETS_SPEC);
    expect(kindOf(s)).toBeUndefined();
    expect(assetsQueryArgs(s, NOW)).toMatchObject({ page: 1, pageSize: 25, sortBy: "assetTag", sortOrder: "asc", kind: undefined, conditionIn: undefined, segment: undefined, now: undefined });
  });

  it("kind=bulk narrows the table and the strip to All + Retired; the mixed strip keeps every segment", () => {
    expect(kindOf(parse("kind=bulk"))).toBe("bulk");
    expect(assetsQueryArgs(parse("kind=serialized"), NOW).kind).toBe("serialized");
    expect(assetSegments("bulk").map((s) => s.key)).toEqual(["all", "retired"]);
    expect(assetSegments(undefined).map((s) => s.key)).toContain("due");
  });

  it("a bulk row sits in the same table: Serial reads bulk and the model line prints n of m in", () => {
    const b = { id: "b", kind: "bulk" as const, assetTag: "B-2", modelId: "m", totalQuantity: 48, availableQuantity: 37, status: "ACTIVE", model: { name: "Gaffer", category: { name: "Grip" } } };
    expect(rowKindOf(b)).toBe("bulk");
    expect(modelSecondLine(b)).toBe("37 of 48 in");
    const row = assetRowOf(b, rowKindOf(b), {});
    expect(row.facts.serial).toEqual({ kind: "text", label: "bulk" });
    expect(row.href).toBe("/assets/registry/b?type=bulk");
    expect(assetsViewCsv([b])).toContain("B-2,Gaffer,Grip,bulk,37,48");
    expect(assetLabels([b, { id: "a", assetTag: "A-1", modelId: "m", model: { name: "Par" } }]).map((l) => l.tag)).toEqual(["A-1", "B-2"]);
  });

  it("the strip ends with the red exception then Retired, and prints the server's counts", () => {
    const segs = assetSegments(undefined, { all: 5, attention: 2, retired: 1 });
    expect(segs.map((s) => s.key)).toEqual(["all", "available", "on-jobs", "maintenance", "due", "attention", "retired"]);
    expect(segs.find((s) => s.key === "attention")).toMatchObject({ alert: true, count: 2 });
    expect(segs.find((s) => s.key === "retired")).toMatchObject({ count: 1 });
    expect(assetSegments("bulk", { all: 5 }).find((s) => s.key === "all")?.count).toBe(5);
  });

  it("a grouped table sorts by its group key", () => {
    expect(groupOf(parse("group=model"))).toBe("model");
    expect(assetsQueryArgs(parse("group=location&sort=status:desc"), NOW)).toMatchObject({ sortBy: "location", sortOrder: "asc" });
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
    const args = assetsQueryArgs(parse("status=AVAILABLE,NOPE&loc=l1,l2&cat=c1&tag=a&model=m1"), NOW);
    expect(args).toMatchObject({ statusIn: ["AVAILABLE"], locationIdIn: ["l1", "l2"], categoryIdIn: ["c1"], tagsHasSome: ["a"], modelIdIn: ["m1"] });
  });

  it("only the T&T segments pass now", () => {
    expect(assetsQueryArgs(parse("seg=attention"), NOW)).toMatchObject({ segment: "attention", now: NOW });
    expect(assetsQueryArgs(parse("seg=available"), NOW).now).toBeUndefined();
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
    expect(bulk.facts.serial).toEqual({ kind: "text", label: "bulk" });
    expect(bulk.href).toBe("/assets/registry/a?type=bulk");
    expect(bulk.flags).toBeUndefined();
  });

  it("flags bulk stock a job return reported missing", () => {
    const b = { id: "b", assetTag: "BELT", modelId: "m", status: "ACTIVE", totalQuantity: 19, availableQuantity: 19, missingQuantity: 1 };
    expect(assetRowOf(b, "bulk", {}).flags).toEqual([{ label: "1 missing", tone: "error" }]);
  });

  it("flags bulk stock a job return took off as damaged", () => {
    const b = { id: "b", assetTag: "BELT", modelId: "m", status: "ACTIVE", totalQuantity: 18, availableQuantity: 18, missingQuantity: 1, damagedQuantity: 2 };
    expect(assetRowOf(b, "bulk", {}).flags).toEqual([{ label: "1 missing", tone: "error" }, { label: "2 damaged", tone: "error" }]);
  });
});

describe("Next due, shelf and Group", () => {
  const day = 86_400_000;
  it("prints the NEARER of T&T and Service, with its own word and the overdue red", () => {
    expect(nearestDue({ nextDue: NOW + 40 * day, nextService: { date: NOW + 10 * day, name: "Annual" } }, NOW)).toMatchObject({ label: expect.stringMatching(/^Service /), tone: "warning" });
    expect(nearestDue({ nextDue: NOW + 10 * day, nextService: { date: NOW + 40 * day, name: "Annual" } }, NOW)?.label).toMatch(/^T&T /);
    expect(nearestDue({ nextService: { date: NOW - 5 * day, name: "Annual" } }, NOW)).toEqual({ label: "Service 5d overdue", tone: "error" });
    expect(nearestDue({ nextDue: null, nextService: null }, NOW)).toBeUndefined();
  });

  it("a unit on a shelf prints the enclosing place as its Location and the shelf as the second line", () => {
    const a = { id: "a", assetTag: "A-1", modelId: "m", location: { name: "Shelf B3" }, locationParentName: "Warehouse A" };
    expect(shelfOf(a)).toBe("Shelf B3");
    expect(shelfOf({ ...a, locationParentName: null })).toBeUndefined();
    expect(assetRowOf(a, "serialized", {}).facts.location).toEqual({ kind: "place", label: "Warehouse A" });
  });

  it("Group offers Category, and the group head falls back to None", () => {
    expect(groupOf(parse("group=category"))).toBe("category");
    expect(assetsQueryArgs(parse("group=category"), NOW)).toMatchObject({ sortBy: "category", sortOrder: "asc" });
    const a = { id: "a", assetTag: "A-1", modelId: "m", model: { name: "Par", category: { name: "Lighting" } } };
    expect(groupKeyOf(a, "category")).toBe("Lighting");
    expect(groupKeyOf({ ...a, model: { name: "Par" } }, "category")).toBe("None");
    expect(groupKeyOf(a, undefined)).toBe("Par");
  });
});
