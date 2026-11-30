"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { PaybackBar } from "@/components/roi/payback-bar";
import { useFormatters } from "@/components/providers/format-provider";
import { useModelRoi } from "@/hooks/use-roi";
import { formatPayback, defaultRoiWindow, type RoiScope } from "@/lib/roi";
import { cn } from "@/lib/utils";

/**
 * What this model has earned, against what it cost to own (§9e). Words, not dropdowns:
 * `Completed & invoiced · Including booked work`, `Last 12 months · All time`, `Show cost & payback`.
 *
 * Revenue comes from the allocation snapshot (every line item's share of the kit or bundle price it
 * was part of), so gear that only ever ships inside a kit still reports earnings. See
 * docs/revenue-allocation-design.md. Cost and payback are hidden until asked for and ABSENT for a
 * `noFinancials` key (`costRedacted`): no toggle, no figure, not even a dash.
 */
const PAGE = 25;

function Word({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn("min-h-11 text-table-cell underline-offset-4 hover:underline md:min-h-8", on ? "font-semibold text-ink underline" : "text-muted hover:text-ink")}
    >
      {children}
    </button>
  );
}

export function ModelRoiTab({ modelId }: { modelId: string }) {
  const { formatCurrency, formatDate } = useFormatters();
  const [scope, setScope] = useState<RoiScope>("earned");
  const [allTime, setAllTime] = useState(false);
  const [showCost, setShowCost] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const window = useMemo(() => (allTime ? undefined : defaultRoiWindow(scope)), [allTime, scope]);
  const { data, isLoading } = useModelRoi(modelId, { scope, from: window?.from, to: window?.to });

  if (isLoading || !data) return <Skeleton className="h-72 w-full" />;
  const costAvailable = !data.costRedacted;
  const costShown = costAvailable && showCost;
  const rows = data.projects.slice(0, shown);
  const money = (n: number | null | undefined) => formatCurrency(n, { cents: false });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-3">
        <Word on={scope === "earned"} onClick={() => setScope("earned")}>Completed &amp; invoiced</Word>
        <Word on={scope === "booked"} onClick={() => setScope("booked")}>Including booked work</Word>
        <span aria-hidden="true" className="text-faint">·</span>
        <Word on={!allTime} onClick={() => setAllTime(false)}>Last 12 months</Word>
        <Word on={allTime} onClick={() => setAllTime(true)}>All time</Word>
        <span className="flex-1" />
        {costAvailable ? <Word on={showCost} onClick={() => setShowCost((s) => !s)}>{showCost ? "Hide cost & payback" : "Show cost & payback"}</Word> : null}
        {/* Tooltip throws without a Provider ancestor and there is no global one. The Trigger is itself a <button>. */}
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger className="min-h-11 text-table-cell text-link underline-offset-4 hover:underline md:min-h-8">How is revenue counted?</TooltipTrigger>
            <TooltipContent className="max-w-xs">
              Revenue is this model&rsquo;s share of every job it went out on, including its slice of any kit or bundle price. Sub-hired units are excluded: that wasn&rsquo;t your capital.
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>

      {data.truncated ? (
        <p className="border-l-2 border-warn pl-3 text-caption text-ink-2">
          Partial picture: this model hit a scan limit. Revenue may be understated{costShown ? " and payback overstated" : ""}. Narrow the date range for exact figures.
        </p>
      ) : null}

      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        <div><div className="mb-1 text-badge font-semibold uppercase tracking-wide text-muted">Revenue attributed</div><div className="font-display text-page-title font-extrabold tabular-nums text-ink">{money(data.revenue)}</div></div>
        <div>
          <div className="mb-1 text-badge font-semibold uppercase tracking-wide text-muted">Revenue per unit</div>
          <div className="font-display text-page-title font-extrabold tabular-nums text-ink">{data.revenuePerUnit != null ? money(data.revenuePerUnit) : "—"}</div>
          <div className="text-caption text-muted">{data.unitsOwned} {data.unitsOwned === 1 ? "unit" : "units"} owned</div>
        </div>
        {costShown ? (
          <>
            <div><div className="mb-1 text-badge font-semibold uppercase tracking-wide text-muted">Fleet cost</div><div className="font-display text-page-title font-extrabold tabular-nums text-ink">{data.fleetCost != null ? money(data.fleetCost) : "—"}</div></div>
            <div><div className="mb-1 text-badge font-semibold uppercase tracking-wide text-muted">Paid for itself</div><div className="font-display text-page-title font-extrabold tabular-nums text-ink">{formatPayback(data.payback)}</div></div>
          </>
        ) : null}
      </div>

      {!costShown ? null : data.fleetCost == null ? (
        <p className="text-caption text-muted">
          {data.unitsOwned === 0
            ? "No units of this model are in the fleet, so there is no capital to measure against."
            : "Set a purchase price on this model's assets, or a default purchase price / replacement cost on the model, to see how far it is from paying for itself."}
        </p>
      ) : (
        <div className="max-w-xl">
          <div className="mb-1 flex items-baseline justify-between text-table-cell">
            <span>Cost recovered</span>
            <span className="t-mono text-caption text-muted">{data.stillToRecover! > 0 ? `${money(data.stillToRecover!)} to break even` : "Fully recovered"}</span>
          </div>
          <PaybackBar payback={data.payback} />
        </div>
      )}

      <section aria-label="Where it earned">
        <div className="mb-1 flex items-baseline gap-2 border-b border-line pb-1">
          <h3 className="text-card-title font-bold text-ink">Where it earned</h3>
          <span className="text-muted tabular-nums">{data.projects.length}</span>
        </div>
        {data.projects.length === 0 ? (
          <p className="py-6 text-table-cell text-muted">No revenue in this window. Widen the date range, or include booked work that hasn&rsquo;t been invoiced yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((p) => (
              <li key={p.projectId}>
                <Link href={`/projects/${p.projectId}`} className="flex min-h-12 items-center gap-3 py-1.5 hover:bg-elev">
                  <span className="t-mono w-14 shrink-0 text-muted">{p.projectNumber}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink">{p.name}</span>
                    <span className="block truncate text-caption text-muted">{p.date ? formatDate(new Date(p.date)) : "—"}</span>
                  </span>
                  <span className="text-caption text-muted">{p.status}</span>
                  <span className="t-mono tabular-nums text-ink">{money(p.revenue)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center gap-3 border-t border-line pt-2 text-caption text-muted">
          <span>Totals · <span className="t-mono text-ink">{money(data.revenue)}</span> · {data.projects.length} {data.projects.length === 1 ? "job" : "jobs"}</span>
          {data.projects.length > rows.length ? (
            <button type="button" className="ml-auto min-h-11 text-link hover:underline md:min-h-0" onClick={() => setShown((n) => n + PAGE)}>
              Show {Math.min(PAGE, data.projects.length - rows.length)} more · {data.projects.length - rows.length} left
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
