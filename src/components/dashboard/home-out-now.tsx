"use client";

import Link from "next/link";
import { Skeleton } from "@/components/ui/skeleton";
import { CompactRow, HomeCard } from "@/components/dashboard/home-parts";
import { CardFigure, CardTextLink } from "@/components/ui/record-cards/card";
import type { HomeData } from "@/components/dashboard/use-home-data";
import { DASHBOARD_LINKS, canOpenLink } from "@/lib/dashboard-links";
import { gearOutWords, joinWords, lateReason, lateWords, outNowWords } from "@/lib/home-words";
import { cn, focusRing } from "@/lib/utils";

/** The facts Out now prints, or null while its reads land. */
function outNowFacts(data: HomeData) {
  const { stats, jobsOut } = data;
  if (!stats || jobsOut === undefined) return null;
  const late = lateWords(stats.overdueReturns, stats.overdueTruncated);
  return {
    out: outNowWords(jobsOut),
    late: late ? { ...late, reason: lateReason(stats.overdueReturns, stats.overdueClosedJobs) } : null,
    gear: gearOutWords({ out: stats.checkedOutAssets, rows: stats.assetRows, rowsTruncated: stats.assetRowsTruncated }),
    outHref: jobsOut > 0 && canOpenLink(DASHBOARD_LINKS.jobsOut, data.permissions) ? DASHBOARD_LINKS.jobsOut.href : undefined,
    chaseHref: canOpenLink(DASHBOARD_LINKS.overdueReturns, data.permissions) ? DASHBOARD_LINKS.overdueReturns.href : undefined,
  };
}

type OutNowFacts = NonNullable<ReturnType<typeof outNowFacts>>;

function GearLine({ gear }: { gear: OutNowFacts["gear"] }) {
  if (!gear) return null;
  return (
    <p className="text-table-cell text-muted">
      <span className="font-mono tabular-nums text-ink-2">{gear.figure}</span> {gear.text}
    </p>
  );
}

function OutNowDesktop({ f }: { f: OutNowFacts }) {
  const figure = <CardFigure>{joinWords(f.out)}</CardFigure>;
  return (
    <>
      <div className="flex flex-col gap-1">
        {f.outHref ? (
          <Link href={f.outHref} title={DASHBOARD_LINKS.jobsOut.tip} className={cn("self-start rounded-sm hover:underline", focusRing)}>
            {figure}
          </Link>
        ) : (
          figure
        )}
        <p className="text-ui-text text-muted">{f.out.sub}</p>
      </div>
      {f.late && (
        <div className="flex flex-col gap-1 border-t border-line pt-3">
          <p className="text-ui-text font-semibold text-t-out">{joinWords(f.late)}</p>
          <p className="text-table-cell text-muted">{f.late.reason}</p>
          {f.chaseHref && (
            <CardTextLink href={f.chaseHref} title={DASHBOARD_LINKS.overdueReturns.tip} className="self-start">
              Chase returns ›
            </CardTextLink>
          )}
        </div>
      )}
      <GearLine gear={f.gear} />
    </>
  );
}

function OutNowCompact({ f }: { f: OutNowFacts }) {
  return (
    <>
      <CompactRow href={f.outHref} title={DASHBOARD_LINKS.jobsOut.tip} count={f.out.count} noun={`${f.out.noun} out`} sub={f.out.sub} />
      {f.late && <CompactRow href={f.chaseHref} title="Chase returns" count={f.late.count} noun={f.late.noun} sub={f.late.reason} tone="error" />}
      {f.gear && (
        <div className="-mx-4 border-t border-line px-4 py-2.5">
          <GearLine gear={f.gear} />
        </div>
      )}
    </>
  );
}

/**
 * Out now (Home B): the jobs live today, the late-returns row (red, with its reason and `Chase returns ›`) only
 * while something is late, and one muted line of gear out of the building.
 */
export function HomeOutNow({ data, compact }: { data: HomeData; compact: boolean }) {
  const f = outNowFacts(data);
  return (
    <HomeCard title="Out now" compact={compact}>
      {!f ? (
        <div className="space-y-2 pb-2" aria-busy="true" aria-label="Loading what is out">
          <Skeleton className="h-10 w-28" />
          <Skeleton className="h-4 w-48" />
        </div>
      ) : compact ? (
        <OutNowCompact f={f} />
      ) : (
        <OutNowDesktop f={f} />
      )}
    </HomeCard>
  );
}
