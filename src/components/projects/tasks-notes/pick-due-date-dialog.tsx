"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

/**
 * `Pick a date…` from a Due menu (spec §8c): one date field. The date is a plain
 * `yyyy-MM-dd` day (a task's due day), applied through the SAME write the other Due
 * choices use; nothing is validated beyond it being a day.
 */
export function PickDueDateDialog({
  subject,
  initial,
  onPick,
  onClose,
}: {
  /** What the date is for: `“Book truck”`, `3 tasks`, `the new task`. */
  subject: string;
  initial?: string;
  onPick: (day: string) => void;
  onClose: () => void;
}) {
  const [day, setDay] = React.useState(initial ?? "");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xs">
        <DialogHeader>
          <DialogTitle>Pick a date</DialogTitle>
          <DialogDescription>Due date for {subject}.</DialogDescription>
        </DialogHeader>
        <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Due date" className="text-base" />
        <DialogFooter>
          <Button type="button" variant="line" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={!day} onClick={() => onPick(day)}>
            Set date
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
