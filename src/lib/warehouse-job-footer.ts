/**
 * The job card's footer line (spec §9.2): ONLY what the stage strip above it cannot say, the accessories still to
 * pick and any skipped (`3 accessories still to pick · 1 skipped`). The strip already prints every stage's line
 * count and the progress bar, so the footer no longer repeats them as `19 of 30 prepped` (DESIGN.md, each fact
 * once): with nothing to add it is null and the footer keeps only its print links.
 */
import { accessoryChildrenOf, type LineItem } from "@/components/warehouse/warehouse-types";

export interface JobFooterCounts { pick: number; prepped: number; out: number; returned: number; deprepped: number }

export function jobFooterText(counts: JobFooterCounts, equipment: readonly LineItem[], skipped = 0): string | null {
  const total = counts.pick + counts.prepped + counts.out + counts.returned + counts.deprepped;
  if (total === 0) return null;
  const acc = equipment.flatMap((li) => accessoryChildrenOf(li)).filter((a) => a.status !== "CANCELLED");
  const packed = acc.filter((a) => a.prepStatus === "PACKED" || a.status === "CHECKED_OUT" || a.status === "RETURNED").length;
  const toPick = acc.length - packed;
  const parts: string[] = [];
  if (toPick > 0) parts.push(`${toPick} ${toPick === 1 ? "accessory" : "accessories"} still to pick`);
  if (skipped > 0) parts.push(`${skipped} skipped`);
  return parts.length ? parts.join(" · ") : null;
}
