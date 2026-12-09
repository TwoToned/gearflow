"use client";

import * as React from "react";

import { useFormatters } from "@/components/providers/format-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { INTERNAL_LABEL } from "@/lib/vocabulary";
import { marginPercent, type BucketSummary } from "./equipment-summary";

/**
 * The project's STORED, recalc-owned anchors (`convex/lib/recalc.ts`, FEATUREDOCS/74).
 * Nothing here is re-summed on the client: the total is the anchors' own
 * `subtotal - discountAmount` (the quote's ex-tax figure). Absent anchor = absent
 * figure, never `$0` (CLAUDE.md "$0 is a PRICE").
 */
export interface EquipmentAnchors {
  subtotal?: number | null;
  discountAmount?: number | null;
  equipmentRevenue?: number | null;
  saleRevenue?: number | null;
  /** Cost of the project's confirmed sub-hire orders; only present when the server sent it. */
  subHireCostTotal?: number | null;
}

export interface BreakdownLine {
  label: string;
  amount: number;
  /** Rendered muted and indented: a part of the line above, not an addition to it. */
  note?: boolean;
}

/** The `Total` figure and the Breakdown's lines, from the stored anchors only. */
export function breakdownOf(
  anchors: EquipmentAnchors | null | undefined,
  subHireCharge: number | null,
): { total: number | null; lines: BreakdownLine[] } {
  if (!anchors || anchors.subtotal == null) return { total: null, lines: [] };
  const discount = anchors.discountAmount ? Math.abs(anchors.discountAmount) : 0;
  const total = anchors.subtotal - discount;
  const present = (label: string, amount: number | null | undefined, note?: boolean): BreakdownLine[] =>
    amount != null && amount !== 0 ? [{ label, amount, note }] : [];
  return {
    total,
    lines: [
      ...present("Gear and kits", anchors.equipmentRevenue),
      ...present("Sub-hire charged on", subHireCharge, true),
      ...present("Sales", anchors.saleRevenue),
      ...present("Services", servicesOf(anchors)),
      ...present("Discounts", discount > 0 ? -discount : null),
      { label: "Total", amount: total },
      ...present("Sub-hire cost of confirmed orders", anchors.subHireCostTotal, true),
    ],
  };
}

/** Services are whatever the subtotal holds beyond gear and sales: derived from the anchors, never summed from rows. */
function servicesOf(a: EquipmentAnchors): number | null {
  if (a.subtotal == null || a.equipmentRevenue == null) return null;
  const services = a.subtotal - a.equipmentRevenue - (a.saleRevenue ?? 0);
  return services > 0.004 ? services : null;
}

/**
 * The Equipment table's footer (spec §7.5): `n lines · n short · n unpriced · n internal (a count, never money) · sub-hire $ · n% margin`
 * on the left; `Breakdown` and `Total $ ex GST` on the right. Margin appears only when the
 * server sent the sub-hire cost.
 */
export function EquipmentFooter({
  summary,
  anchors,
  className,
}: {
  summary: BucketSummary;
  /** Absent on a non-live version (no stored totals of its own): the counts still print, the total does not. */
  anchors?: EquipmentAnchors | null;
  className?: string;
}) {
  const { formatCurrency } = useFormatters();
  const [open, setOpen] = React.useState(false);
  const money = (n: number) => formatCurrency(n, { cents: "whenNeeded" });
  const { total, lines } = breakdownOf(anchors, summary.subHireCharge);
  const margin = marginPercent(summary.subHireCharge, summary.subHireCost);
  return (
    <div
      className={cn("flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-line px-1 pt-3 text-caption text-muted tabular-nums", className)}
      data-testid="equipment-footer"
    >
      <span>
        {summary.lines} {summary.lines === 1 ? "line" : "lines"}
        {summary.shortLines > 0 ? <span className={summary.shortHard ? "text-red-text" : "text-warn"}> · {summary.shortLines} short</span> : null}
        {summary.unpriced > 0 ? <span className="text-warn"> · {summary.unpriced} unpriced</span> : null}
        {summary.internal > 0 ? <span> · {summary.internal} {INTERNAL_LABEL.toLowerCase()}</span> : null}
        {summary.subHireCharge != null ? (
          <span className="text-ink-2">
            {" "}· sub-hire {money(summary.subHireCharge)}
            {margin != null ? ` · ${margin}% margin` : ""}
          </span>
        ) : null}
      </span>
      <span className="flex-1" />
      {total != null ? (
        <>
          <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>
            Breakdown
          </Button>
          <span>
            Total <b className="text-reading-body font-semibold text-ink">{money(total)}</b> ex GST
          </span>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Breakdown</DialogTitle>
                <DialogDescription>Where the total comes from, ex GST.</DialogDescription>
              </DialogHeader>
              <dl className="divide-y divide-line">
                {lines.map((l) => (
                  <div key={l.label} className={cn("flex items-baseline justify-between gap-4 py-2 text-ui-text", l.note && "pl-4 text-muted")}>
                    <dt>{l.label}</dt>
                    <dd className={cn("tabular-nums", l.label === "Total" ? "font-semibold text-ink" : "text-ink-2")}>{formatCurrency(l.amount, { cents: "whenNeeded" })}</dd>
                  </div>
                ))}
              </dl>
              <DialogFooter>
                <Button type="button" variant="line" onClick={() => setOpen(false)}>
                  Close
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      ) : null}
    </div>
  );
}
