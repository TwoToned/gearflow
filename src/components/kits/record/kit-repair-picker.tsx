"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn, focusRing } from "@/lib/utils";

export interface RepairUnit {
  assetId: string;
  tag: string;
  name: string;
}

/**
 * Page-level `Book a repair…` on a kit: which tagged unit is it for? Only serialised members can be
 * repaired (a maintenance record points at an asset), so the list is just those. Picking one hands off to
 * the existing Report issue dialog, which is the one maintenance write: this component writes nothing.
 */
export function KitRepairPicker({ open, onOpenChange, units, onPick }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  units: RepairUnit[];
  onPick: (unit: RepairUnit) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const unit = units.find((u) => u.assetId === picked) ?? (units.length === 1 ? units[0] : null);
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setPicked(null); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Book a repair</DialogTitle>
          <DialogDescription>Which unit in this kit needs the repair?</DialogDescription>
        </DialogHeader>
        {units.length === 0 ? (
          <p className="text-table-cell text-muted">This kit has no tagged units. A bulk item can&apos;t be booked for repair.</p>
        ) : (
          <ul role="radiogroup" aria-label="Unit to repair" className="max-h-72 divide-y divide-line overflow-y-auto rounded-md border border-line">
            {units.map((u) => {
              const on = unit?.assetId === u.assetId;
              return (
                <li key={u.assetId}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setPicked(u.assetId)}
                    className={cn("flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left text-table-cell md:min-h-9", on && "bg-paper-2", focusRing)}
                  >
                    <span aria-hidden="true" className={cn("size-3.5 shrink-0 rounded-full border", on ? "border-4 border-ink" : "border-control-line")} />
                    <span className="t-mono font-medium text-ink">{u.tag}</span>
                    <span className="min-w-0 flex-1 truncate text-muted">{u.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <DialogFooter>
          <Button type="button" variant="line" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" disabled={!unit} onClick={() => unit && onPick(unit)}>Continue</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
