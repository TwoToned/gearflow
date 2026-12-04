"use client";
// use-client: a controlled dialog (R-8.1.1)

import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** A case with gear packed in it, asked to be deleted (the server refuses `NOT_EMPTY`). */
export interface BlockedCaseDelete {
  id: string;
  label: string;
  packed: number;
}

/**
 * `LX-04 can't be deleted yet` (mockup `casedelete`): a delete the server would refuse, said up front
 * with the way out. Only the warehouse can unpack gear; the plan alone never blocks a delete. No write
 * happens here, so there is nothing to undo.
 */
export function CaseDeleteBlockedDialog({ target, projectId, onClose }: { target: BlockedCaseDelete | null; projectId: string; onClose: () => void }) {
  return (
    <Dialog open={target != null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        {target && (
          <>
            <DialogHeader>
              <DialogTitle>{target.label} can’t be deleted yet</DialogTitle>
              <DialogDescription>
                {target.packed} {target.packed === 1 ? "line is" : "lines are"} packed in it. Unpack {target.packed === 1 ? "it" : "them"} in the warehouse first; the plan alone never blocks a delete.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="line" onClick={onClose}>
                OK
              </Button>
              <Button asChild>
                <Link href={`/warehouse/${projectId}`}>Open the warehouse page ↗</Link>
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
