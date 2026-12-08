"use client";

import { AlertTriangle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { ConfirmImpact } from "@/hooks/use-confirm-status-gate";
import { projectStatusLabels } from "@/lib/status-labels";

type DialogWords = { title: string; body?: string; note: string; action: string };

const CONFIRM_WORDS: DialogWords = {
  title: "Confirming this job will create a gap",
  note: "This is a heads-up, not a block — you can still confirm.",
  action: "Confirm anyway",
};

/** The closing variant's words (Completed / Invoiced with gear still out). */
function closingImpactWords(impact: Pick<ConfirmImpact, "gearOutLines" | "closingTo">): DialogWords {
  const n = impact.gearOutLines ?? 0;
  const status = projectStatusLabels[impact.closingTo ?? ""] ?? "closed";
  return {
    title: "This job still has gear out",
    body: `${n} item${n === 1 ? " is" : "s are"} still out. Marking the job ${status} doesn't return ${n === 1 ? "it" : "them"}: ${n === 1 ? "it stays" : "they stay"} an overdue return until received on the job's warehouse page.`,
    note: "This is a heads-up, not a block. You can still change the status.",
    action: `Mark ${status} anyway`,
  };
}

/** The confirm preview's hard-overbooking finding, only when non-zero. */
function OverbookFinding({ models, qty }: { models: number; qty: number }) {
  if (models <= 0) return null;
  return (
    <p>
      {models} model{models === 1 ? "" : "s"} would go <strong className="text-t-out">hard-overbooked</strong> ({qty} unit
      {qty === 1 ? "" : "s"} short) once this project&apos;s demand is treated as confirmed.
    </p>
  );
}

/** The confirm preview's unconfirmed-crew finding, only when non-zero. */
function CrewFinding({ crew }: { crew: number }) {
  if (crew <= 0) return null;
  return <p>{crew} crew assignment{crew === 1 ? "" : "s"} on this project {crew === 1 ? "isn't" : "aren't"} confirmed yet.</p>;
}

/**
 * Confirm-time gate dialog (spec decision, WS3 #942) — shown ONLY when
 * confirming this project would create hard overbookings and/or leave crew
 * unconfirmed, or (`gearOutLines`) when marking it Completed / Invoiced while
 * gear is still out. Non-blocking: its primary always proceeds with the same
 * status change the user asked for; there is no code path where this dialog
 * prevents it.
 */
export function ConfirmStatusImpactDialog({
  open,
  impact,
  pending,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  impact: ConfirmImpact | null;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const words = impact?.gearOutLines ? closingImpactWords(impact) : CONFIRM_WORDS;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-warn" />
            {words.title}
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-1.5 text-left">
              {words.body ? <p>{words.body}</p> : null}
              <OverbookFinding models={impact?.hardOverbookingModelCount ?? 0} qty={impact?.hardOverbookingQty ?? 0} />
              <CrewFinding crew={impact?.unconfirmedCrewCount ?? 0} />
              <p className="t-micro text-muted">{words.note}</p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="line" onClick={onCancel} disabled={pending}>Cancel</Button>
          <Button variant="primary" onClick={onConfirm} disabled={pending}>{words.action}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
