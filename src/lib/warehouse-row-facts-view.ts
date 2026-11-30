/**
 * The client view of `warehouseDetail.rowFacts` (warehouse job page, spec 9.2): lookups the row builders read.
 * Everything is derived on the server from rows other writes own; this module only indexes it. A fact that did
 * not arrive (still loading, cut by the read budget, or the caller may not read it) is ABSENT, never a pass.
 */
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import type { LineItem } from "@/components/warehouse/warehouse-types";

export type RowFactsData = NonNullable<FunctionReturnType<typeof api.warehouseDetail.rowFacts>>;

export interface UnitCheck { failed: number; passed: number; labels: string[] }
export interface SkippedAccessory { accessoryId: string; name: string; tag: string | null; reason: string | null }
export interface PoFact { number: string; dueAt?: number }

export interface RowFacts {
  /** `A3-14`, or `A3-14 +2` when the line's units sit on several shelves. */
  shelfOf: (li: LineItem) => string | undefined;
  poOf: (li: LineItem) => PoFact | undefined;
  skippedOf: (li: LineItem) => SkippedAccessory[];
  /** The latest check run for one unit of a line (by its asset / bulk asset id). */
  unitCheck: (li: LineItem, unitKey: string | null | undefined) => UnitCheck | undefined;
  /** Units of the line whose latest check failed (feeds `n failed check` and `n need you`). */
  failedUnits: (li: LineItem) => number;
  skippedTotal: number;
  truckLine?: { kind: "truck" | "client"; date: number | null; time: string | null; vehicle: string | null } | null;
  packerName?: string | null;
}

export const EMPTY_ROW_FACTS: RowFacts = {
  shelfOf: () => undefined, poOf: () => undefined, skippedOf: () => [], unitCheck: () => undefined, failedUnits: () => 0, skippedTotal: 0,
};

const unitKeyOf = (u: { assetId: string | null; bulkAssetId: string | null }, li: LineItem) => u.assetId ?? u.bulkAssetId ?? li.assetId ?? li.bulkAssetId;

export function buildRowFacts(data: RowFactsData | null | undefined): RowFacts {
  if (!data) return EMPTY_ROW_FACTS;
  const checks = new Map(data.checks.map((c) => [`${c.lineItemId}\u0000${c.unitKey ?? ""}`, { failed: c.failed, passed: c.passed, labels: c.failedLabels }]));
  const pos = new Map(data.purchaseOrders.map((p) => [p.modelId, { number: p.number, dueAt: p.dueAt }]));
  const skipped = new Map<string, SkippedAccessory[]>();
  for (const s of data.skipped) skipped.set(s.lineItemId, [...(skipped.get(s.lineItemId) ?? []), { accessoryId: s.accessoryId, name: s.name, tag: s.tag, reason: s.reason }]);
  const unitCheck = (li: LineItem, key: string | null | undefined) => checks.get(`${li.id}\u0000${key ?? ""}`);
  return {
    shelfOf: (li) => {
      const names = [...new Set((li.units?.length ? li.units : [{ assetId: li.assetId, bulkAssetId: li.bulkAssetId }]).map((u) => {
        const k = unitKeyOf(u as { assetId: string | null; bulkAssetId: string | null }, li);
        return k ? data.shelves[k] : undefined;
      }).filter((n): n is string => !!n))];
      return names.length === 0 ? undefined : names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
    },
    poOf: (li) => (li.modelId ? pos.get(li.modelId) : undefined),
    skippedOf: (li) => skipped.get(li.id) ?? [],
    unitCheck,
    failedUnits: (li) => (li.units ?? []).filter((u) => (unitCheck(li, unitKeyOf(u, li))?.failed ?? 0) > 0).length,
    skippedTotal: data.skipped.length,
    truckLine: data.header.outbound,
    packerName: data.header.packerName,
  };
}
