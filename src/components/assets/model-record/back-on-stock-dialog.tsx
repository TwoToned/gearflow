"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

/** Which off-stock count the dialog puts back: missing (`Mark found…`) or damaged (`Mark repaired…`). */
export type BackOnStockBucket = "missing" | "damaged";

/** A whole number 1..held, else null. */
export function validBackOnStockCount(raw: string, held: number): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= held ? n : null;
}

const WORDS: Record<BackOnStockBucket, { title: (tag: string) => string; why: string; field: string; verb: string }> = {
  missing: { title: (tag) => `How many ${tag} turned up?`, why: "reported missing on a job return. Found ones go back on the shelf.", field: "Found", verb: "found" },
  damaged: { title: (tag) => `How many ${tag} are fixed?`, why: "came back damaged on a job return. Repaired ones go back on the shelf.", field: "Repaired", verb: "repaired" },
};

/** `Mark found…` / `Mark repaired…` on bulk stock: how many of the off-stock units are usable again. */
export function BackOnStockDialog({
  bucket, tag, held, pending, onConfirm, onCancel,
}: {
  bucket: BackOnStockBucket;
  tag: string;
  held: number;
  pending: boolean;
  onConfirm: (count: number) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(String(held));
  const count = validBackOnStockCount(value, held);
  const w = WORDS[bucket];
  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{w.title(tag)}</DialogTitle>
          <DialogDescription>{held} {w.why}</DialogDescription>
        </DialogHeader>
        <Input
          aria-label={w.field} type="number" inputMode="numeric" min={1} max={held} value={value} autoFocus
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && count && !pending) onConfirm(count); }}
          className="h-11 text-base"
        />
        <DialogFooter>
          <Button variant="line" onClick={onCancel}>Cancel</Button>
          <Button disabled={count === null || pending} onClick={() => count && onConfirm(count)}>Mark {count ?? ""} {w.verb}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
