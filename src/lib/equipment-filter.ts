/**
 * The Equipment tab's Find + Filter (spec §7, prototype `matches()`): pure and
 * React-free. The state lives in the URL (`?q=`, `?filter=`) like `ListPage`
 * does; this module is the vocabulary and the per-line predicate.
 *
 * Every test reads a fact the row already carries (the DERIVED overbooking
 * answer, `isUnpricedLine`, `isLinePriceHidden`, the review marker): nothing is
 * stored and nothing is re-derived here.
 */
import type { LineItemData } from "@/components/projects/equipment-row-types";
import { isLinePriceHidden } from "@/lib/category-pricing-display";
import { isUnpricedLine } from "@/lib/equipment-row-model";
import type { OverbookedInfo } from "@/lib/overbooking-core";
import { INTERNAL_LABEL } from "@/lib/vocabulary";
import { isTextLine } from "../../convex/lib/textLine";

export const EQUIPMENT_FILTERS = ["all", "short", "unpriced", "subhire", "optional", "internal", "hidden", "review"] as const;
export type EquipmentFilter = (typeof EQUIPMENT_FILTERS)[number];

/** The menu words. */
export const EQUIPMENT_FILTER_LABELS: Record<EquipmentFilter, string> = {
  all: "All",
  short: "Short",
  unpriced: "Unpriced",
  subhire: "Sub-hire",
  optional: "Optional",
  internal: INTERNAL_LABEL,
  hidden: "Hidden on documents",
  review: "Needs review",
};

/** The button's words: `Filter ▾`, or the active filter's own name once one is set. */
export function equipmentFilterButtonLabel(filter: EquipmentFilter): string {
  return filter === "all" ? "Filter" : EQUIPMENT_FILTER_LABELS[filter];
}

/** Junk in the URL falls back to `all`. */
export function parseEquipmentFilter(value: string | null | undefined): EquipmentFilter {
  return (EQUIPMENT_FILTERS as readonly string[]).includes(value ?? "") ? (value as EquipmentFilter) : "all";
}

export interface EquipmentFilterState {
  q: string;
  filter: EquipmentFilter;
}

export function isFilterActive(f: EquipmentFilterState | undefined): boolean {
  return !!f && (f.filter !== "all" || f.q.trim() !== "");
}

/** What a line's test needs from its surroundings. */
export interface EquipmentFilterCtx {
  over?: OverbookedInfo | null;
  inRollup: boolean;
  hasOpenMarker: boolean;
}

/** Find: name (a text line's words), note, and a kit/accessory member's name (the prototype's "group member"). */
export function lineMatchesFind(item: LineItemData, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const hay = [
    item.description,
    item.model?.name,
    item.kit?.name,
    item.notes,
    item.supplier?.name,
    ...(item.childLineItems ?? []).flatMap((k) => [k.description, k.model?.name]),
  ];
  return hay.some((t) => typeof t === "string" && t.toLowerCase().includes(needle));
}

type LineTest = (item: LineItemData, ctx: EquipmentFilterCtx) => boolean;

const hiddenOnDocs: LineTest = (item, ctx) =>
  !item.isContainerLineItem && isLinePriceHidden({ pricingDisplay: ctx.inRollup ? "ROLLUP" : "ITEMISED", revealPriceInRollup: item.revealPriceInRollup });

const TESTS: Record<EquipmentFilter, LineTest> = {
  all: () => true,
  short: (_item, ctx) => !!ctx.over && ctx.over.overBy > 0,
  unpriced: (item) => isUnpricedLine(item),
  subhire: (item) => item.subHireId != null || item.type === "SUBHIRE",
  optional: (item) => !!item.isOptional,
  // The DERIVED verdict, so a line inside an Internal group or category (or a kit) matches too.
  internal: (item) => !!item.internal,
  hidden: hiddenOnDocs,
  review: (_item, ctx) => ctx.hasOpenMarker,
};

/**
 * A text line (words, convex/lib/textLine.ts) is never Short, Unpriced, Sub-hire, Optional, Internal, Hidden on documents or
 * Needs review: only `All` keeps it. Find still matches its words (they are its `description`).
 */
export function lineMatchesFilter(item: LineItemData, filter: EquipmentFilter, ctx: EquipmentFilterCtx): boolean {
  if (isTextLine(item)) return filter === "all";
  return TESTS[filter](item, ctx);
}

export function lineMatches(item: LineItemData, state: EquipmentFilterState, ctx: EquipmentFilterCtx): boolean {
  return lineMatchesFind(item, state.q) && lineMatchesFilter(item, state.filter, ctx);
}
