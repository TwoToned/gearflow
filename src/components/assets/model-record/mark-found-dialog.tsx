"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

/** A whole number 1..missing, else null. */
export function validFoundCount(raw: string, missing: number): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= missing ? n : null;
}

/** `Mark found…` on bulk stock: how many of the missing units turned up (they go back on the shelf). */
export function MarkFoundDialog({
  tag, missing, pending, onConfirm, onCancel,
}: {
  tag: string;
  missing: number;
  pending: boolean;
  onConfirm: (count: number) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(String(missing));
  const count = validFoundCount(value, missing);
  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>How many {tag} turned up?</DialogTitle>
          <DialogDescription>{missing} reported missing on a job return. Found ones go back on the shelf.</DialogDescription>
        </DialogHeader>
        <Input
          aria-label="Found" type="number" inputMode="numeric" min={1} max={missing} value={value} autoFocus
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && count && !pending) onConfirm(count); }}
          className="h-11 text-base"
        />
        <DialogFooter>
          <Button variant="line" onClick={onCancel}>Cancel</Button>
          <Button disabled={count === null || pending} onClick={() => count && onConfirm(count)}>Mark {count ?? ""} found</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
