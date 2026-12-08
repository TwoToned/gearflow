import { describe, it, expect } from "vitest";

import type { LineItemData } from "@/components/projects/equipment-row-types";
import {
  equipmentFilterButtonLabel,
  isFilterActive,
  lineMatches,
  lineMatchesFilter,
  lineMatchesFind,
  parseEquipmentFilter,
} from "./equipment-filter";

const line = (over: Partial<LineItemData> = {}) =>
  ({ id: "l", description: "MAC Aura", quantity: 1, unitPrice: 50, lineTotal: 50, type: "EQUIPMENT", ...over }) as unknown as LineItemData;
const ctx = { inRollup: false, hasOpenMarker: false };

describe("equipment filter", () => {
  it("parses the URL value; junk falls back to all", () => {
    expect(parseEquipmentFilter("short")).toBe("short");
    expect(parseEquipmentFilter("nonsense")).toBe("all");
    expect(parseEquipmentFilter(null)).toBe("all");
  });

  it("the button names the active filter, `Filter` when none", () => {
    expect(equipmentFilterButtonLabel("all")).toBe("Filter");
    expect(equipmentFilterButtonLabel("hidden")).toBe("Hidden on documents");
  });

  it("active only when Find has text or a filter is set", () => {
    expect(isFilterActive({ q: "  ", filter: "all" })).toBe(false);
    expect(isFilterActive({ q: "x", filter: "all" })).toBe(true);
    expect(isFilterActive({ q: "", filter: "short" })).toBe(true);
    expect(isFilterActive(undefined)).toBe(false);
  });

  it("Find reads the name, the note, the supplier and a member's name, case-insensitively", () => {
    expect(lineMatchesFind(line(), "aura")).toBe(true);
    expect(lineMatchesFind(line({ notes: "Hung from truss" }), "TRUSS")).toBe(true);
    expect(lineMatchesFind(line({ childLineItems: [line({ description: "Rain cover" })] }), "rain")).toBe(true);
    expect(lineMatchesFind(line(), "dimmer")).toBe(false);
    expect(lineMatchesFind(line(), "")).toBe(true);
  });

  it("Short reads the derived overbooking answer", () => {
    expect(lineMatchesFilter(line(), "short", { ...ctx, over: { overBy: 2 } as never })).toBe(true);
    expect(lineMatchesFilter(line(), "short", ctx)).toBe(false);
  });

  it("Unpriced is the row flag's own rule: a blank price (never $0), or added under a lock", () => {
    expect(lineMatchesFilter(line({ unitPrice: null }), "unpriced", ctx)).toBe(true);
    expect(lineMatchesFilter(line({ unitPrice: 0 }), "unpriced", ctx)).toBe(false);
    expect(lineMatchesFilter(line({ pricedUnderLock: true }), "unpriced", ctx)).toBe(true);
    expect(lineMatchesFilter(line({ unitPrice: null, isContainerLineItem: true }), "unpriced", ctx)).toBe(false);
  });

  it("Sub-hire, Optional and Needs review", () => {
    expect(lineMatchesFilter(line({ subHireId: "s1" }), "subhire", ctx)).toBe(true);
    expect(lineMatchesFilter(line({ isOptional: true }), "optional", ctx)).toBe(true);
    expect(lineMatchesFilter(line(), "optional", ctx)).toBe(false);
    expect(lineMatchesFilter(line(), "review", { ...ctx, hasOpenMarker: true })).toBe(true);
  });

  it("Hidden on documents: only inside a combined-price category and not revealed", () => {
    expect(lineMatchesFilter(line(), "hidden", ctx)).toBe(false);
    expect(lineMatchesFilter(line(), "hidden", { ...ctx, inRollup: true })).toBe(true);
    expect(lineMatchesFilter(line({ revealPriceInRollup: true }), "hidden", { ...ctx, inRollup: true })).toBe(false);
  });

  it("Find and Filter combine", () => {
    expect(lineMatches(line({ isOptional: true }), { q: "aura", filter: "optional" }, ctx)).toBe(true);
    expect(lineMatches(line({ isOptional: true }), { q: "zzz", filter: "optional" }, ctx)).toBe(false);
  });

  it("the Internal filter matches by the DERIVED verdict (own flag or inherited) and never a text line", () => {
    expect(lineMatchesFilter(line({ internal: true, internalSource: "line" }), "internal", ctx)).toBe(true);
    expect(lineMatchesFilter(line({ internal: true, internalSource: "category" }), "internal", ctx)).toBe(true);
    expect(lineMatchesFilter(line(), "internal", ctx)).toBe(false);
    expect(lineMatchesFilter(line({ type: "TEXT", internal: true }), "internal", ctx)).toBe(false);
    expect(parseEquipmentFilter("internal")).toBe("internal");
    expect(equipmentFilterButtonLabel("internal")).toBe("Internal");
  });
});
