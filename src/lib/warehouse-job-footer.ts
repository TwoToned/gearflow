/**
 * The job card's footer line (spec §9.2, prototype `renderFoot`): `18 of 30 prepped · accessories: 30 packed ·
 * 11 to pick`. Derived on read from the strip's own line counts and the accessory lines' prep state; a
 * skipped accessory has no data source here, so that clause is not printed (FEATUREDOCS/12 "Needs backend").
 */
import { accessoryChildrenOf, type LineItem } from "@/components/warehouse/warehouse-types";

export interface JobFooterCounts { pick: number; prepped: number; out: number; returned: number; deprepped: number }

export function jobFooterText(counts: JobFooterCounts, equipment: readonly LineItem[], skipped = 0): string | null {
  const total = counts.pick + counts.prepped + counts.out + counts.returned + counts.deprepped;
  if (total === 0) return null;
  const acc = equipment.flatMap((li) => accessoryChildrenOf(li)).filter((a) => a.status !== "CANCELLED");
  const packed = acc.filter((a) => a.prepStatus === "PACKED" || a.status === "CHECKED_OUT" || a.status === "RETURNED").length;
  const parts = [`${total - counts.pick} of ${total} prepped`];
  if (acc.length > 0) parts.push(`accessories: ${packed} packed · ${acc.length - packed} to pick${skipped > 0 ? ` · ${skipped} skipped` : ""}`);
  else if (skipped > 0) parts.push(`${skipped} skipped`);
  return parts.join(" · ");
}
