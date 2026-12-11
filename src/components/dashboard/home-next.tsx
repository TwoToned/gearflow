"use client";

import Link from "next/link";
import { useFormatters } from "@/components/providers/format-provider";
import { Skeleton } from "@/components/ui/skeleton";
import { HomeCard } from "@/components/dashboard/home-parts";
import { CardTextLink } from "@/components/ui/record-cards/card";
import type { HomeData, HomeUpcomingJob } from "@/components/dashboard/use-home-data";
import { DASHBOARD_LINKS, canOpenLink } from "@/lib/dashboard-links";
import { formatDayMonthParts } from "@/lib/formatters";
import { nextJobs, nextTail } from "@/lib/home-words";
import { jobStatusLabel } from "@/lib/list-views/jobs";
import { cn, focusRing } from "@/lib/utils";

/** `31 Dec` as a stacked block, then the job's name and `Thu 31 Dec – Fri 1 Jan · Quoted`. */
function NextRow({ job, compact }: { job: HomeUpcomingJob; compact: boolean }) {
  const { config, formatWeekdayDayMonth } = useFormatters();
  if (job.rentalStartDate == null) return null;
  const { day, month } = formatDayMonthParts(job.rentalStartDate, config);
  const start = formatWeekdayDayMonth(job.rentalStartDate);
  const end = job.rentalEndDate != null ? formatWeekdayDayMonth(job.rentalEndDate) : null;
  const range = end && end !== start ? `${start} – ${end}` : start;
  return (
    <Link
      href={`/projects/${job.id}`}
      className={cn("group flex min-h-11 items-center rounded-sm text-ink", "gap-3", focusRing)}
    >
      <span
        aria-hidden
        className={cn(
          "flex flex-none flex-col items-center justify-center rounded-[10px] bg-elev",
          compact ? "h-11 w-10" : "h-12 w-11",
        )}
      >
        <span className={cn("font-display font-extrabold leading-none tabular-nums", "text-section-header")}>{day}</span>
        <span className="text-badge text-muted">{month}</span>
      </span>
      <span className="min-w-0">
        <span className={cn("block truncate font-semibold group-hover:underline", "text-ui-text")}>{job.name}</span>
        <span className={cn("block text-muted", "text-caption")}>
          {range} · {jobStatusLabel(job.status)}
        </span>
      </span>
    </Link>
  );
}

/**
 * Next (Home B): the jobs going out in the coming three weeks (`dashboardLists.upcoming`, quoted and booked), as
 * dated rows, then one line saying what else is coming and `Schedule ›`.
 */
export function HomeNext({ data, compact }: { data: HomeData; compact: boolean }) {
  const canSchedule = canOpenLink(DASHBOARD_LINKS.schedule, data.permissions);
  if (!data.upcoming) {
    return (
      <HomeCard title="Next" compact={compact}>
        <div className="space-y-2 pb-2" aria-busy="true" aria-label="Loading what goes out next">
          <Skeleton className="h-12 w-full" />
        </div>
      </HomeCard>
    );
  }
  const next = nextJobs(data.upcoming, data.now);
  return (
    <HomeCard title="Next" compact={compact}>
      {next.rows.length > 0 && (
        <div className="flex flex-col gap-2">
          {next.rows.map((job) => (
            <NextRow key={job.id} job={job} compact={compact} />
          ))}
        </div>
      )}
      <p className="text-table-cell text-muted">{nextTail({ shown: next.rows.length, more: next.more, moreIsFloor: next.moreIsFloor })}</p>
      {canSchedule && (
        <CardTextLink href={DASHBOARD_LINKS.schedule.href} title={DASHBOARD_LINKS.schedule.tip} className={cn("self-start", compact && "mb-2")}>
          Schedule ›
        </CardTextLink>
      )}
    </HomeCard>
  );
}
