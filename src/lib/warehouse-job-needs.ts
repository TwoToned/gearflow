/**
 * `n need you` (spec §9.2, prototype `hasProblem`): the lines that want a person, derived on read from the
 * same facts the row's red chips print (`statusFlagsFor`): short on stock (To pick only), missing accessories,
 * damaged units. A failed prep check is not a fact this page loads, so it is not counted (see FEATUREDOCS/12).
 */
import { isInPickPrepStage, type LineItem } from "@/components/warehouse/warehouse-types";
import { statusFlagsFor } from "@/lib/warehouse-job-row-facts";

export function needsYouIds(items: readonly LineItem[], shortById: ReadonlyMap<string, number>): Set<string> {
  const ids = new Set<string>();
  for (const li of items) {
    const pick = isInPickPrepStage(li);
    if (statusFlagsFor(li, { short: pick ? shortById.get(li.id) ?? 0 : 0, pick }).length > 0) ids.add(li.id);
  }
  return ids;
}
