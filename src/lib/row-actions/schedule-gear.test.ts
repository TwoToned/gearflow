import { describe, expect, it, vi } from "vitest";
import { buildScheduleGearBulkActions, buildScheduleGearRowActions } from "@/lib/row-actions/schedule-gear";

const fn = vi.fn();
const base = { shortQty: 2, canSubHire: true, canModel: true, openModel: fn, openOverbookings: fn, openSubHire: fn };

describe("buildScheduleGearRowActions", () => {
  it("short model: Open model, Overbookings, Sub-hire n…", () => {
    const items = buildScheduleGearRowActions(base).items;
    expect(items.map((i) => i.key)).toEqual(["open-model", "overbookings", "sub-hire"]);
    expect(items[2].label).toBe("Sub-hire 2…");
  });
  it("Sub-hire is absent when not short or without subHire:create; Open model absent without model:read", () => {
    expect(buildScheduleGearRowActions({ ...base, shortQty: 0 }).items.map((i) => i.key)).toEqual(["open-model", "overbookings"]);
    expect(buildScheduleGearRowActions({ ...base, canSubHire: false, canModel: false }).items.map((i) => i.key)).toEqual(["overbookings"]);
  });
});

describe("buildScheduleGearBulkActions", () => {
  it("carries the count of short models in the verb", () => {
    const [a] = buildScheduleGearBulkActions(3, true, fn);
    expect(a.label(3)).toBe("Sub-hire 3 short");
  });
  it("is empty with nothing short or without permission", () => {
    expect(buildScheduleGearBulkActions(0, true, fn)).toEqual([]);
    expect(buildScheduleGearBulkActions(2, false, fn)).toEqual([]);
  });
});
