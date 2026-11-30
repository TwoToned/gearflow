"use client";

import Link from "next/link";

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useFormatters } from "@/components/providers/format-provider";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { api } from "../../../../convex/_generated/api";

export interface HistoryTarget { assetId: string; tag: string }

/**
 * `Where it has been` (warehouse row / unit ⋯): one asset's jobs and audit rows, newest first, bounded server-side
 * (`activityLog.assetHistory`). Read-only; nothing here writes. A caller without project read sees the audit rows
 * only (the server leaves `jobs` empty), and money in a diff is already redacted by the read.
 */
export function AssetHistorySheet({ orgId, target, onClose }: { orgId: string | undefined; target: HistoryTarget | null; onClose: () => void }) {
  const { formatDate } = useFormatters();
  const data = useAuthedQuery(api.activityLog.assetHistory, orgId && target ? { orgId, assetId: target.assetId } : "skip");
  return (
    <Sheet open={target !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Where {target?.tag} has been</SheetTitle>
          <SheetDescription>Its jobs and changes, newest first.</SheetDescription>
        </SheetHeader>
        {data === undefined && target ? <Skeleton className="mt-4 h-24 w-full" /> : null}
        {data === null && <p className="mt-4 text-caption text-muted">That asset was not found.</p>}
        {data ? (
          <div className="mt-4 space-y-5">
            <section aria-label="Jobs">
              <h3 className="t-label mb-1.5">Jobs</h3>
              {data.jobs.length === 0 ? <p className="text-caption text-muted">Not on a job yet.</p> : (
                <ul className="divide-y divide-line">
                  {data.jobs.map((j, i) => (
                    <li key={`${j.projectId}-${i}`} className="py-1.5 text-ui-text">
                      <Link href={`/projects/${j.projectId}`} className="font-medium text-ink hover:underline">#{j.projectNumber} {j.name}</Link>
                      <span className="block text-caption text-muted">
                        {j.checkedOutAt ? `Out ${formatDate(new Date(j.checkedOutAt))}` : "Not out yet"}
                        {j.returnedAt ? ` · back ${formatDate(new Date(j.returnedAt))}` : ""}
                        {j.returnCondition && j.returnCondition !== "GOOD" ? ` · ${j.returnCondition.toLowerCase()}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section aria-label="Changes">
              <h3 className="t-label mb-1.5">Changes</h3>
              {data.items.length === 0 ? <p className="text-caption text-muted">No recorded changes.</p> : (
                <ul className="divide-y divide-line">
                  {data.items.map((r) => (
                    <li key={r.id} className="py-1.5 text-ui-text">
                      {r.summary}
                      <span className="block text-caption text-muted">{r.user?.name ?? r.userName} · {formatDate(r.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
