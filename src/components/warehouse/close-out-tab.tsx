"use client";

import { useFormatters } from "@/components/providers/format-provider";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useServerQuery } from "@/hooks/use-server-query";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { useWarehouseCloseForProject, fingerprintWarehouseClose } from "@/hooks/use-back-office";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";

import { useConvex, useConvexAuth } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { useWarehouseCloseWrites } from "@/hooks/use-warehouse-close-writes";
import { useActiveOrganization } from "@/lib/auth-client";
import { useCanDo } from "@/lib/use-permissions";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  closeOutNotice, closeOutReported, closeOutTiles, type CloseOutStageCounts, type CloseOutSummary,
} from "@/lib/warehouse-close-out";
import { cn } from "@/lib/utils";

/**
 * The Close-out stage body (prototype `renderCloseout`, J32): the stage-count tiles, one notice (what is still open,
 * or that everything is back), the lines reported on return with a way to charge for them, and `Close out job`.
 * The numbers are the server's own (`closeOutSummary`); closing out stays a confirmed move with no Undo.
 */
export function CloseOutTab({
  projectId,
  counts,
  onChanged,
}: {
  projectId: string;
  /** The stage strip's own counts (the tiles). */
  counts: CloseOutStageCounts;
  /** Notify the parent warehouse page to refresh its project composite after a close-out. */
  onChanged?: () => void;
}) {
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const canClose = useCanDo("warehouse", "close");
  const { formatDate } = useFormatters();
  const { closeOut } = useWarehouseCloseWrites();
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();

  const [confirmStep, setConfirmStep] = useState(0); // 0 = none, 1 = first click

  // Browser-direct: the close-out summary is a one-shot Convex read; RBAC warehouse:close is enforced in-query.
  const { data: summary, isLoading, refetch } = useServerQuery({
    queryKey: ["close-out-summary", orgId, projectId, isAuthenticated],
    queryFn: () => convex.query(api.warehouseCloses.closeOutSummary, { orgId: orgId!, projectId }),
    enabled: !!orgId && isAuthenticated,
  });

  // Cross-tab live sync: if another staffer closes this project, the fingerprint changes and we re-fetch.
  const closeDoc = useWarehouseCloseForProject(orgId, projectId);
  const closeFp = fingerprintWarehouseClose(closeDoc);
  const prevCloseFp = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (closeFp !== undefined && prevCloseFp.current !== undefined && closeFp !== prevCloseFp.current) {
      refetch();
    }
    if (closeFp !== undefined) prevCloseFp.current = closeFp;
  }, [closeFp, refetch]);

  const closeMutation = useServerMutation({
    mutationFn: () => closeOut(projectId),
    onSuccess: () => {
      toast.success("Job closed out successfully");
      refetch();
      onChanged?.();
      setConfirmStep(0);
    },
    onError: (e) => {
      toast.error(e.message);
      setConfirmStep(0);
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-4 pt-2" aria-busy="true">
        <Skeleton className="h-16 rounded-[var(--r)]" />
        <Skeleton className="h-24 rounded-[var(--r)]" />
      </div>
    );
  }

  if (!summary) return null;

  const s = summary as unknown as CloseOutSummary;
  const notice = closeOutNotice(s.pendingCount);
  const reported = closeOutReported(s.exceptions);

  return (
    <div className="flex max-w-3xl flex-col gap-4 py-1" data-testid="close-out">
      {s.alreadyClosed && (
        <div className="flex items-center gap-3 rounded-[var(--r)] border-l-[3px] border-l-ok bg-card p-4 ring-1 ring-line">
          <CheckCircle2 className="h-5 w-5 text-ok shrink-0" />
          <div>
            <p className="text-ui-text font-medium text-ok">Job closed out</p>
            <p className="text-caption text-muted">
              Closed{s.closedBy ? ` by ${s.closedBy}` : ""}{s.closedAt ? ` on ${formatDate(s.closedAt)}` : ""}
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2.5">
        {closeOutTiles(counts).map((t) => (
          <div key={t.key} className="rounded-[var(--r)] border border-line p-3">
            <div className="text-badge font-semibold text-muted">{t.label}</div>
            <div className="t-mono text-[22px] font-bold tabular-nums text-ink">{t.count}</div>
          </div>
        ))}
      </div>

      <p className="text-table-cell text-ink-2" role="status">
        <b className={cn("font-semibold", notice.open ? "text-warn" : "text-ok")}>{notice.head}</b>
        {notice.rest ? <>&nbsp;{notice.rest}</> : null}
      </p>

      {reported.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-badge font-semibold text-muted">Reported on return · charge the client?</h3>
          <ul>
            {reported.map((r) => (
              <li key={r.id} className="flex items-start gap-2 border-t border-line py-2 text-table-cell">
                <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap font-medium", r.missing ? "text-t-out" : "text-warn")}>
                  <span aria-hidden="true" className="size-[7px] rounded-full bg-current" />
                  {r.word}
                </span>
                <span className="min-w-0 flex-1 text-ink-2">
                  {r.name}{r.tag ? <> · <span className="t-mono text-muted">{r.tag}</span></> : null}
                </span>
              </li>
            ))}
          </ul>
          <Link href={`/projects/${projectId}?tab=finance`} className="mt-1 inline-block text-caption text-muted underline underline-offset-2 hover:text-ink">
            Charge the client on the job&apos;s Finance tab
          </Link>
        </div>
      )}

      {!s.alreadyClosed && canClose && (
        <div>
          {confirmStep === 0 ? (
            <Button onClick={() => setConfirmStep(1)} disabled={!s.canClose || closeMutation.isPending}>
              Close out job
            </Button>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-ui-text text-muted">Are you sure? This action cannot be undone.</p>
              <Button variant="line" size="sm" onClick={() => setConfirmStep(0)}>Cancel</Button>
              <Button size="sm" onClick={() => closeMutation.mutate()} disabled={closeMutation.isPending} loading={closeMutation.isPending}>
                Confirm close
              </Button>
            </div>
          )}
          {!s.canClose && <p className="mt-1.5 text-caption text-muted">Close-out is blocked until every item is back.</p>}
        </div>
      )}
    </div>
  );
}
