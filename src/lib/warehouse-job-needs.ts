/**
 * `n need you` (spec §9.2, prototype `hasProblem`): the lines that want a person, derived on read from the
 * same facts the row's red chips print (`statusFlagsFor`): short on stock (To pick only), a failed check
 * (the unit's latest run, `warehouseDetail.rowFacts`), missing accessories, damaged units.
 */
import { isInPickPrepStage, type LineItem } from "@/components/warehouse/warehouse-types";
import { statusFlagsFor } from "@/lib/warehouse-job-row-facts";
import type { RowFacts } from "@/lib/warehouse-row-facts-view";

export function needsYouIds(items: readonly LineItem[], shortById: ReadonlyMap<string, number>, facts?: RowFacts): Set<string> {
  const ids = new Set<string>();
  for (const li of items) {
    const pick = isInPickPrepStage(li);
    if (statusFlagsFor(li, { short: pick ? shortById.get(li.id) ?? 0 : 0, pick, facts }).length > 0) ids.add(li.id);
  }
  return ids;
}
