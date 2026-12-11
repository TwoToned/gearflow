"use client";

import Link from "next/link";
import { Skeleton } from "@/components/ui/skeleton";
import { CompactRow, HomeCard } from "@/components/dashboard/home-parts";
import type { HomeData } from "@/components/dashboard/use-home-data";
import type { WaitingRow } from "@/lib/home-words";
import { cn, focusRing } from "@/lib/utils";

/** `Clients  3 quotes with clients · $337.15 quoted  ›`: the label column, the count and one fact, the row opening its list. */
function WaitingRowDesktop({ row }: { row: WaitingRow }) {
  const body = (
    <>
      <span className="text-caption text-muted">{row.label}</span>
      <span className={cn("min-w-0 text-ui-text", row.tone === "warning" ? "text-warn" : "text-ink")}>
        <span className="group-hover:underline">
          {row.count} {row.noun}
        </span>
        {row.fact && <span className="tabular-nums"> · {row.fact}</span>}
      </span>
      <span aria-hidden className="text-muted">
        {row.link ? "›" : ""}
      </span>
    </>
  );
  const cls = "grid min-h-11 grid-cols-[56px_minmax(0,1fr)_12px] md:min-h-10 items-center gap-3 border-t border-line pt-2 first:border-t-0 first:pt-0";
  if (!row.link) return <div className={cls}>{body}</div>;
  return (
    <Link href={row.link.href} title={row.link.tip} className={cn("group rounded-sm", cls, focusRing)}>
      {body}
    </Link>
  );
}

/**
 * Waiting on (Home B): Clients (quotes out), Money (overdue invoices) and Crew (offers with no answer), each its
 * count plus one fact and opening its own list. A row with nothing waiting is absent; the money fact is absent below
 * the job-cost line (`financeHub.hubCounts` sends no `money`), never zero.
 */
export function HomeWaitingOn({ data, compact }: { data: HomeData; compact: boolean }) {
  const { rows, loading } = data.waiting;
  return (
    <HomeCard title="Waiting on" compact={compact}>
      {rows.length === 0 && loading ? (
        <div className="space-y-2 pb-2" aria-busy="true" aria-label="Loading what is waiting">
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-full" />
        </div>
      ) : rows.length === 0 ? (
        <p className={cn("text-table-cell text-muted", compact && "pb-3")}>Nothing is waiting on anyone.</p>
      ) : compact ? (
        rows.map((r) => <CompactRow key={r.key} href={r.link?.href} title={r.link?.tip} count={r.count} noun={r.noun} sub={r.fact} tone={r.tone} />)
      ) : (
        <div className="flex flex-col">
          {rows.map((r) => (
            <WaitingRowDesktop key={r.key} row={r} />
          ))}
        </div>
      )}
    </HomeCard>
  );
}
