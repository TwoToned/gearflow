import { describe, expect, it } from "vitest";
import { cellAt, shortModelsOnDay, type GearData } from "./schedule-gear";

const DAY = 86_400_000;
const D0 = Date.UTC(2026, 10, 9);
const cell = (short: number, unknown = false) => ({ held: 0, pencilled: 0, free: short > 0 ? 0 : 3, short, atRisk: 0, unknown });

function data(rows: { id: string; name: string; shorts: number[] }[]): GearData {
  return {
    dayStarts: [0, 1, 2, 3, 4].map((i) => D0 + i * DAY),
    rows: rows.map((r) => ({ modelId: r.id, name: r.name, cells: r.shorts.map((s) => cell(s)), claims: [] })),
  } as unknown as GearData;
}

describe("cellAt run", () => {
  it("spans the consecutive short days around the opened day", () => {
    const d = data([{ id: "m1", name: "MAC", shorts: [0, 2, 2, 1, 0] }]);
    expect(cellAt(d, "m1", "2026-11-11")?.run).toEqual({ from: "2026-11-10", to: "2026-11-12" });
  });
  it("is null on a day that is not short", () => {
    const d = data([{ id: "m1", name: "MAC", shorts: [0, 2, 2, 1, 0] }]);
    expect(cellAt(d, "m1", "2026-11-09")?.run).toBeNull();
  });
});

describe("shortModelsOnDay", () => {
  it("lists the short models, biggest first", () => {
    const d = data([
      { id: "a", name: "Aura", shorts: [0, 1, 0, 0, 0] },
      { id: "b", name: "Beam", shorts: [0, 3, 0, 0, 0] },
      { id: "c", name: "Cyc", shorts: [0, 0, 0, 0, 0] },
    ]);
    expect(shortModelsOnDay(d, "2026-11-10")).toEqual([
      { modelId: "b", name: "Beam", short: 3 },
      { modelId: "a", name: "Aura", short: 1 },
    ]);
    expect(shortModelsOnDay(d, "2026-11-20")).toEqual([]);
  });
});
