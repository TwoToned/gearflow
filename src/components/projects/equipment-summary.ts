/**
 * What the Equipment table says ABOUT itself (spec §7.1/§7.5): the category
 * head's derived subtotal + `n short` / `n unpriced`, and the footer's line
 * counts and sub-hire charge/margin. Pure; nothing here is stored.
 *
 * The subtotal is the same arithmetic `computeTotals` (convex/lib/recalc.ts,
 * steps 1-2b) bills: a priced Project Group is its bundle (`price x qty - discount`,
 * floored at 0, members NOT added again, except a member "Charged as extra",
 * which bills its own total beside the bundle; an unpriced group bills only its
 * custom extras: `convex/lib/groupExtra.ts` is that one rule), a standalone line is its stored `lineTotal`
 * unless optional, and a sub-hire group is its `charge`. A line with no price
 * contributes nothing and a category with nothing priced is BLANK, never $0
 * (CLAUDE.md "$0 is a PRICE"). Cost is only ever read from a sub-hire group,
 * and is `null` whenever the server did not send it. A text line (words only,
 * convex/lib/textLine.ts) is never a line here: not in `n lines`, `n short`,
 * `n unpriced` or the subtotal. An INTERNAL line or group (convex/lib/internalLine.ts: gear the client is never
 * quoted or billed for) is never in the subtotal or `n unpriced`; it is only counted, as `internal` (a count, never
 * money). The stamped `internal` on each row is the DERIVED verdict, inherited ones included.
 */
import { isUnpricedLine, softShort } from "@/lib/equipment-row-model";
import { isUnpricedGroup } from "../../../convex/lib/unpricedLine";
import { billsAsGroupExtra } from "../../../convex/lib/groupExtra";
import { isTextLine } from "../../../convex/lib/textLine";
import type { OverbookedInfo } from "@/lib/overbooking-core";
import type { CategoryData, GroupData, LineItemData, SubHireGroupData } from "./equipment-row-types";
import { isHiddenFromList } from "./equipment-rows";

const num = (v: unknown): number | null => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

export type OverbookedMap = Record<string, OverbookedInfo>;

export interface EquipmentSummaryInput {
  categories: CategoryData[];
  uncategorizedItems: LineItemData[];
  orphanProjectGroups: GroupData[];
  orphanSubHireGroups: SubHireGroupData[];
  overbookedMap: OverbookedMap;
}

export interface BucketSummary {
  /** Table lines in the bucket: loose lines + groups + sub-hire groups (never a group's members). */
  lines: number;
  /** Units short of stock, summed (the category head's `n short`). */
  shortUnits: number;
  /** Lines short of stock (the footer's `n short`). */
  shortLines: number;
  /** Any short line is a HARD conflict (not only pencilled work): the `n short` word is red, else orange like its lines. */
  shortHard: boolean;
  /** Loose lines and groups still without a price (members of a group are priced by the bundle, never counted). */
  unpriced: number;
  /** Internal gear lines (loose lines and group members, by any source): a count only, never a sum. */
  internal: number;
  /** Derived subtotal; `null` when nothing in the bucket is priced. */
  amount: number | null;
  /** Sub-hire groups' charge; `null` when there are none. */
  subHireCharge: number | null;
  /** Their cost, `null` when there are none or any group's cost was not sent. */
  subHireCost: number | null;
}

const shortOf = (map: OverbookedMap, item: LineItemData): number => {
  if (item.subHireId != null) return 0;
  const o = map[item.id];
  return o && o.overBy > 0 ? o.overBy : 0;
};

/** A Project Group's derived charge: its bundle (`price x qty - discount`) plus any custom extras it bills on top. */
export function groupAmount(g: GroupData): number | null {
  // An Internal group bills nothing (and neither do its members).
  if (g.internal) return null;
  const price = num(g.price);
  const bundle = Math.max(0, (price ?? 0) * (g.quantity ?? 0) - (num(g.discount) ?? 0));
  // The ONE rule for what bills beside (or, in an unpriced group, instead of) the bundle: convex/lib/groupExtra.ts.
  const extras = (g.lineItems ?? []).filter((i) => billsAsGroupExtra({ ...i, groupId: g.id }, price != null && price > 0));
  if (price == null && !extras.some((i) => num(i.lineTotal) != null)) return null;
  return bundle + extras.reduce((s, i) => s + (num(i.lineTotal) ?? 0), 0);
}

/** A line the table counts: shown in the list and not a text line. */
const countsAsLine = (i: LineItemData): boolean => !isHiddenFromList(i) && !isTextLine(i);

/** Summarise one bucket of the table (a category, the uncategorised bucket, or the whole job). */
export function summarizeBucket(
  loose: LineItemData[],
  groups: GroupData[],
  subHireGroups: SubHireGroupData[],
  overbookedMap: OverbookedMap,
): BucketSummary {
  const lines = loose.filter(countsAsLine);
  const members = groups.flatMap((g) => (g.lineItems ?? []).filter(countsAsLine));
  const all = [...lines, ...members];
  const shorts = all.map((i) => shortOf(overbookedMap, i));
  const shortHard = all.some((i) => shortOf(overbookedMap, i) > 0 && !softShort(overbookedMap[i.id]!));
  const hire = subHireTotals(subHireGroups);
  const amount = sumOrNull([
    ...lines.filter((i) => !i.isOptional && !i.internal).map((i) => num(i.lineTotal)),
    ...groups.map(groupAmount),
    hire.charge,
  ]);
  return {
    lines: lines.length + groups.length + subHireGroups.length,
    shortUnits: shorts.reduce((n, s) => n + s, 0),
    shortLines: shorts.filter((s) => s > 0).length,
    shortHard,
    // Members of a group are priced by its bundle, so only loose lines and the groups themselves count.
    unpriced: lines.filter(isUnpricedLine).length + groups.filter(isUnpricedGroup).length,
    internal: all.filter((i) => i.internal).length,
    amount,
    subHireCharge: hire.charge,
    subHireCost: hire.cost,
  };
}

function sumOrNull(parts: Array<number | null>): number | null {
  const present = parts.filter((p): p is number => p != null);
  return present.length > 0 ? present.reduce((s, p) => s + p, 0) : null;
}

/** Charge and cost of a bucket's sub-hire groups; the cost is `null` unless the server sent EVERY group's. */
function subHireTotals(groups: SubHireGroupData[]): { charge: number | null; cost: number | null } {
  const costs = groups.map((g) => num(g.cost));
  return {
    charge: sumOrNull(groups.map((g) => num(g.charge))),
    cost: costs.every((c) => c != null) ? sumOrNull(costs) : null,
  };
}

/** One category's head figures. */
export function summarizeCategory(cat: CategoryData, overbookedMap: OverbookedMap): BucketSummary {
  return summarizeBucket(cat.lineItems ?? [], cat.groups, cat.subHireGroupTargets ?? [], overbookedMap);
}

/** The whole table: every category plus the uncategorised bucket. */
export function summarizeJob(input: EquipmentSummaryInput): BucketSummary {
  const parts = [
    ...input.categories.map((c) => summarizeCategory(c, input.overbookedMap)),
    summarizeBucket(input.uncategorizedItems, input.orphanProjectGroups, input.orphanSubHireGroups, input.overbookedMap),
  ];
  const sumOrNull = (pick: (p: BucketSummary) => number | null) =>
    parts.some((p) => pick(p) != null) ? parts.reduce((s, p) => s + (pick(p) ?? 0), 0) : null;
  const allCostKnown = parts.every((p) => p.subHireCharge == null || p.subHireCost != null);
  return {
    lines: parts.reduce((s, p) => s + p.lines, 0),
    shortUnits: parts.reduce((s, p) => s + p.shortUnits, 0),
    shortLines: parts.reduce((s, p) => s + p.shortLines, 0),
    shortHard: parts.some((p) => p.shortHard),
    unpriced: parts.reduce((s, p) => s + p.unpriced, 0),
    internal: parts.reduce((s, p) => s + p.internal, 0),
    amount: sumOrNull((p) => p.amount),
    subHireCharge: sumOrNull((p) => p.subHireCharge),
    subHireCost: allCostKnown ? sumOrNull((p) => p.subHireCost) : null,
  };
}

/** Margin percent on a charge, whole numbers; `null` unless both figures exist and the charge is positive. */
export function marginPercent(charge: number | null, cost: number | null): number | null {
  if (charge == null || cost == null || charge <= 0) return null;
  return Math.round(((charge - cost) / charge) * 100);
}
