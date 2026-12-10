import { describe, expect, it } from "vitest";
import { freeStripSummary, freeStripVaries, isLowDay, stockLead, type FreeCell, type ModelStock } from "./model-record";

const stock: ModelStock = { owned: 12, out: 3, inService: 1, free: 4, reserved: 2 };
const cells = (...n: number[]): FreeCell[] => n.map((free) => ({ unknown: false, free }));

describe("stockLead with the availability claims", () => {
  it("names the job that holds the units, summing every holding job", () => {
    expect(stockLead(stock, [{ projectNumber: "#2341", name: "Hilton gala", qty: 4 }])).toBe("4 free · 4 held for #2341 Hilton gala");
    expect(stockLead(stock, [{ projectNumber: "#2341", name: "Hilton gala", qty: 2 }, { projectNumber: "#2350", name: "Expo", qty: 1 }])).toBe(
      "4 free · 3 held for #2341 Hilton gala and 1 other job",
    );
  });
  it("says nothing held when the claims are read and empty, and falls back to unit status before they arrive", () => {
    expect(stockLead(stock, [])).toBe("4 free");
    expect(stockLead(stock)).toBe("4 free · 2 reserved");
  });
});

describe("free-units strip", () => {
  it("a day is low at half the fleet or under; an unknown day is never low", () => {
    expect(isLowDay({ unknown: false, free: 6 }, 12)).toBe(true);
    expect(isLowDay({ unknown: false, free: 7 }, 12)).toBe(false);
    expect(isLowDay({ unknown: true }, 12)).toBe(false);
  });
  it("summarises the lowest day, and prints nothing when any day could not be read", () => {
    expect(freeStripSummary(cells(5, 4, 3))).toBe("Free units never drop below 3 in the next 3 days");
    expect(freeStripSummary(cells(5, 1, 3))).toBe("Free units drop to 1 in the next 3 days");
    expect(freeStripSummary([...cells(5), { unknown: true }])).toBeNull();
    expect(freeStripSummary([])).toBeNull();
  });
  it("says nothing, and hides the strip, when every day reads today's free count", () => {
    expect(freeStripSummary(cells(4, 4, 4), 4)).toBeNull();
    expect(freeStripVaries(cells(4, 4, 4), 4)).toBe(false);
    expect(freeStripSummary(cells(4, 2, 4), 4)).toBe("Free units drop to 2 in the next 3 days");
    expect(freeStripVaries(cells(4, 2, 4), 4)).toBe(true);
    expect(freeStripVaries([...cells(4), { unknown: true }], 4)).toBe(true);
  });
});
