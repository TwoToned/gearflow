"use client";
// An org-wide warehouse view (what's out right now), not personal work: the
// rows, the count and the View all (the floor) are all the whole org's.

import Link from "next/link";
import { useNativeDashboardStats, useNativeFloorJobs } from "@/hooks/use-native-dashboard";
import { useStableNow } from "@/hooks/use-stable-now";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusWord } from "@/components/ui/status-word";
import { WidgetCount } from "@/components/dashboard/widget-chrome";
import { HomeJobRowMenu } from "@/components/dashboard/widgets/home-job-row-menu";
import { useCanDo } from "@/lib/use-permissions";
import { DASHBOARD_LINKS } from "@/lib/dashboard-links";
import { floorBackText } from "@/lib/home-rows";
import { jobStatusLabel } from "@/lib/list-views/jobs";
import { getStatusIntent } from "@/lib/status-colors";
import { cn, focusRing } from "@/lib/utils";

interface LiveJob {
  id: string;
  name: string;
  projectNumber: string;
  status: string;
  rentalEndDate?: string | number | null;
  client?: { name?: string | null } | null;
}

function LiveJobRow({ job, now }: { job: LiveJob; now: number }) {
  const canFloor = useCanDo("warehouse", "read");
  const back = floorBackText(job.rentalEndDate ? new Date(job.rentalEndDate).getTime() : null, now);
  const sub = job.client?.name ?? "";
  // The row opens the floor (§6c.2); the job is one ⋯ away. Without warehouse read the floor is closed, so the job.
  const floorHref = canFloor ? `/warehouse/${job.id}` : `/projects/${job.id}`;
  return (
    <div className="flex min-h-[52px] items-center gap-1 border-t border-line">
    <Link href={floorHref} className={cn("group flex min-w-0 flex-1 items-center gap-3 py-2", focusRing)}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold text-ink group-hover:underline">
          {job.name}
          <span className="ml-1.5 font-mono text-[12px] font-medium text-muted">{job.projectNumber}</span>
        </span>
        {sub && <span className="block truncate text-[12.5px] text-muted">{sub}</span>}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-px">
        {/* The real status word: `Out` for CHECKED_OUT, `On site` for ON_SITE (the live widget said "On site" for both). */}
        <StatusWord status={{ label: jobStatusLabel(job.status), intent: getStatusIntent("project", job.status) }} className="text-[12.5px]" />
        {back && <span className={cn("whitespace-nowrap text-[12.5px]", back.late ? "text-t-out" : "text-muted")}>{back.text}</span>}
      </span>
    </Link>
    <HomeJobRowMenu jobId={job.id} name={job.name} kind="floor" />
    </div>
  );
}

/** On the floor now (§6c.2): rows in two columns, soonest due back first, overdue in red. */
export function OnTheFloorNowWidget({ orgId }: { orgId: string | undefined }) {
  const page = useNativeFloorJobs(orgId);
  // The Overdue returns tile's own read (same args, one subscription): a closed job with gear still out is in no
  // `Out` row, so the empty state must not claim nothing is out while that tile says 57 items are.
  const { data: stats } = useNativeDashboardStats(orgId);
  const now = useStableNow();
  if (!page) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }
  const live = page.items as unknown as LiveJob[];
  const stillOut = stats?.overdueReturns ?? 0;
  if (page.total === 0 && stillOut > 0) {
    return (
      <p className="py-3 text-[13.5px] text-muted">
        <span className="font-semibold text-ink">No job is out right now,</span> but {stillOut} item{stillOut === 1 ? " is" : "s are"} still
        out past their job&apos;s end.{" "}
        <Link href={DASHBOARD_LINKS.overdueReturns.href} className={cn("whitespace-nowrap text-ink underline-offset-2 hover:underline", focusRing)}>
          Overdue returns ›
        </Link>
      </p>
    );
  }
  if (page.total === 0) {
    return (
      <p className="py-3 text-[13.5px] text-muted">
        <span className="font-semibold text-ink">Nothing out right now.</span> The warehouse is full and calm. Enjoy it.
      </p>
    );
  }
  return (
    <>
      <WidgetCount>{page.total} live</WidgetCount>
      <div className="grid gap-x-8 sm:grid-cols-2 [&>div:first-child]:border-t-0 sm:[&>div:nth-child(2)]:border-t-0">
        {live.map((p) => (
          <LiveJobRow key={p.id} job={p} now={now} />
        ))}
      </div>
    </>
  );
}
