"use client";

import { useRouter } from "next/navigation";
import { AlertTriangle, ExternalLink } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PeakShort } from "@/lib/schedule-gear-short";

/**
 * Bulk `Sub-hire n short` (spec §9o.5): every ticked short model with its
 * shortfall and the jobs causing it. It writes nothing: a sub-hire is covered on
 * a job's Equipment tab by the existing `coverShortfallNative` (all-or-nothing,
 * exact Undo), so each job here opens that tab. Same grammar as the single-model
 * `SubHireShortfallDialog` on the Overbookings board.
 */
export function SubHireShortDialog({ models, onClose }: { models: PeakShort[] | null; onClose: () => void }) {
  const router = useRouter();
  const open = !!models;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-t-out" />
            Sub-hire {models?.length ?? 0} short
          </DialogTitle>
          <DialogDescription>Open a job below and cover its shortfall from its Equipment tab. Nothing is written here.</DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[50vh] flex-col gap-4 overflow-y-auto">
          {models?.map((m) => (
            <section key={m.modelId} className="flex flex-col gap-1.5">
              <h3 className="text-ui-text font-medium text-ink">
                {m.name} <span className="font-mono text-t-out">short {m.qty}</span>
              </h3>
              {m.jobs.length === 0 ? (
                <p className="text-caption text-muted">No contributing jobs to show.</p>
              ) : (
                m.jobs.map((j) => (
                  <Button
                    key={j.id}
                    variant="line"
                    className="justify-between"
                    onClick={() => {
                      onClose();
                      router.push(`/projects/${j.id}?tab=equipment`);
                    }}
                  >
                    <span className="truncate">
                      {j.projectNumber} — {j.name} · short {j.qty}
                    </span>
                    <ExternalLink className="h-4 w-4 shrink-0" />
                  </Button>
                ))
              )}
            </section>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
