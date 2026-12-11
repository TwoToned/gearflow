"use client";
// use-client: live Convex subscriptions and the viewer's own clock (R-8.1.1)

import Link from "next/link";
import { Plus } from "lucide-react";
import { useActiveOrganization } from "@/lib/auth-client";
import { useIsMobile } from "@/hooks/use-mobile";
import { useClientNow } from "@/hooks/use-client-now";
import { useFormatters } from "@/components/providers/format-provider";
import { Button } from "@/components/ui/button";
import { PinnedAboveBottomNav } from "@/components/ui/bulk-bar";
import { HomeFooter } from "@/components/dashboard/home-footer";
import { HomeNext } from "@/components/dashboard/home-next";
import { HomeOutNow } from "@/components/dashboard/home-out-now";
import { HomeWaitingOn } from "@/components/dashboard/home-waiting-on";
import { useHomeData, type HomeData } from "@/components/dashboard/use-home-data";
import { formatWeekdayLongDayMonth } from "@/lib/formatters";
import { homeHeadline } from "@/lib/home-words";
import { cn } from "@/lib/utils";

/** Holds a line's height while its words load. */
const BLANK = " ";

/** The ONE headline, once the floor's reads are in (a blank line holds its place until then). */
function headlineOf(data: HomeData): string {
  if (!data.roleLoading && !data.canReadJobs) return "Home";
  if (!data.stats || data.jobsOut === undefined) return BLANK;
  return homeHeadline({ jobsOut: data.jobsOut, lateItems: data.stats.overdueReturns, lateTruncated: data.stats.overdueTruncated });
}

function NewJobButton({ className }: { className?: string }) {
  return (
    <Button asChild variant="halo" className={className}>
      <Link href="/projects/new">
        <Plus className="h-4 w-4" /> New job
      </Link>
    </Button>
  );
}

/** The date, the ONE headline and (desktop) `+ New job`. */
function HomeHeader({ data, compact }: { data: HomeData; compact: boolean }) {
  const { config } = useFormatters();
  // The server's clock is UTC: the date waits for the viewer's own clock (no wrong day after midnight).
  const today = useClientNow();
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="text-table-cell text-muted">{today ? formatWeekdayLongDayMonth(today, config) : BLANK}</p>
        {/* The app's one page-title style (24px/800, DESIGN.md 2026-10-19), not the mockup's 34px. */}
        <h1 className="t-page-title text-ink">{headlineOf(data)}</h1>
      </div>
      {!compact && <NewJobButton />}
    </header>
  );
}

/**
 * `/dashboard`, Home B "Out, next, waiting on" (FEATUREDOCS/81). The date, one headline naming the state of the
 * floor and `+ New job` (the only primary); then Out now, Next and Waiting on as three cards (one column on a
 * phone, in the same order, with compact rows); then a quiet footer. Every figure comes from an existing read.
 */
export default function DashboardPage() {
  const compact = useIsMobile();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const data = useHomeData(orgId);
  // While the role loads the two job cards hold their place (skeletons); a role that can't read jobs has neither.
  const showJobs = data.roleLoading || data.canReadJobs;

  return (
    <div className={cn("mx-auto flex max-w-[1120px] flex-col", compact ? "gap-4 pb-20" : "gap-5")}>
      <HomeHeader data={data} compact={compact} />

      <div className={cn("grid items-start gap-3 md:gap-4", compact ? "grid-cols-1" : "grid-cols-[repeat(auto-fit,minmax(300px,1fr))]")}>
        {showJobs && <HomeOutNow data={data} compact={compact} />}
        {showJobs && <HomeNext data={data} compact={compact} />}
        <HomeWaitingOn data={data} compact={compact} />
      </div>

      <HomeFooter data={data} orgId={orgId} compact={compact} />

      {compact && (
        <PinnedAboveBottomNav>
          <NewJobButton className="h-11 w-full text-[15px]" />
        </PinnedAboveBottomNav>
      )}
    </div>
  );
}
