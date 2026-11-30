"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Quick reasons for leaving an accessory behind (typed text is always allowed; the server needs 1-500 characters). */
export const SKIP_REASONS = ["Client has their own", "Not needed on this job", "Out of stock", "Faulty"] as const;

export interface SkipAccessoryTarget { lineId: string; accessoryId: string; name: string; parentName: string }

/**
 * `Skip for this job…` (warehouse accessory ⋯): asks WHY, then leaves the accessory off this job's plan. The same
 * reason the office types in "Edit accessories"; it prints on the row as `Skipped · reason`. Writes nothing itself.
 */
export function SkipAccessoryDialog({ target, pending, onCancel, onConfirm }: {
  target: SkipAccessoryTarget | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const trimmed = reason.trim();
  return (
    <Dialog open={target !== null} onOpenChange={(open) => { if (!open) { setReason(""); onCancel(); } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Skip {target?.name} for this job?</DialogTitle>
          <DialogDescription>
            It stays off {target?.parentName} on this job only. Say why: the office sees it on the line, and Pack anyway puts it back.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick reasons">
          {SKIP_REASONS.map((r) => (
            <Button key={r} type="button" size="sm" variant={trimmed === r ? "primary" : "line"} onClick={() => setReason(r)}>{r}</Button>
          ))}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="skip-reason">Reason</Label>
          <Input id="skip-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Why is it staying behind?" autoFocus />
        </div>
        <DialogFooter>
          <Button type="button" variant="line" onClick={() => { setReason(""); onCancel(); }}>Cancel</Button>
          <Button type="button" loading={pending} disabled={trimmed.length === 0} onClick={() => onConfirm(trimmed)}>Skip it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
