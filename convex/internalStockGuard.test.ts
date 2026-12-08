import { describe, test, expect } from "vitest";
import { aggregateDemandByModel, sweepModelConflicts, type BoardLineItem, type BoardProject } from "./lib/overbookingBoard";
import { buildInternalIndex } from "./lib/internalLine";

/**
 * Internal gear is ORDINARY stock demand: no availability / overbooking reader learns the Internal predicate.
 * This pins that rule: an internal line on a confirmed job holds stock HARD, so another job is short by the
 * overage, and a category-internal line behaves identically.
 */
const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 10);
const END = START + 2 * DAY;
const range = { start: START - DAY, end: END + DAY };
const proj = (id: string): BoardProject => ({ id, name: id, projectNumber: id, status: "CONFIRMED", isTemplate: false, rentalStartDate: START, rentalEndDate: END });
const projects = new Map([["A", proj("A")], ["B", proj("B")]]);

function shortBy(lines: (BoardLineItem & { internal?: true; categoryId?: string })[]) {
  const agg = aggregateDemandByModel(range, lines, projects).get("m")!;
  return { agg, ...sweepModelConflicts(agg.hardClaims, agg.pencilledClaims, 2) };
}

describe("internal lines are ordinary stock demand", () => {
  const b: BoardLineItem = { id: "b", projectId: "B", modelId: "m", quantity: 1, status: "CONFIRMED", type: "EQUIPMENT", createdAt: 2 };

  test("a line-internal 2x line holds hard stock; the other job is short by 1", () => {
    const a = { id: "a", projectId: "A", modelId: "m", quantity: 2, status: "CONFIRMED", type: "EQUIPMENT", createdAt: 1, internal: true as const };
    expect(buildInternalIndex([a], [], []).line("a").internal).toBe(true);
    const { agg, hardSegments, pencilledSegments } = shortBy([a, b]);
    expect(agg.hardClaims.get("A")?.qty).toBe(2);
    expect(agg.pencilledClaims.size).toBe(0);
    expect(pencilledSegments).toEqual([]);
    expect(hardSegments).toHaveLength(1);
    expect(hardSegments[0].overByProject.get("B")).toBe(1);
    expect(hardSegments[0].overByProject.has("A")).toBe(false);
  });

  test("a category-internal line gives the same result", () => {
    const a = { id: "a", projectId: "A", modelId: "m", quantity: 2, status: "CONFIRMED", type: "EQUIPMENT", createdAt: 1, categoryId: "c" };
    expect(buildInternalIndex([a], [], [{ id: "c", internal: true }]).line("a").source).toBe("category");
    const { agg, hardSegments } = shortBy([a, b]);
    expect(agg.hardClaims.get("A")?.qty).toBe(2);
    expect(hardSegments[0].overByProject.get("B")).toBe(1);
  });
});
