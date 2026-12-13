"use client";

import { projectStatusLabel } from "@/lib/job-lifecycle";
import { useMemo, useState } from "react";
import Link from "next/link";

import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { PaybackBar } from "@/components/roi/payback-bar";
import { useFormatters } from "@/components/providers/format-provider";
import { useModelRoi, type ModelRoiData } from "@/hooks/use-roi";
import { formatPayback, defaultRoiWindow, type RoiScope } from "@/lib/roi";
import { cn } from "@/lib/utils";
import { CardDetail, CardFigure, CardLabel, NoticeCard, RecordCard } from "@/components/ui/record-cards/card";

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

const linkWord = "min-h-11 text-table-cell text-link underline-offset-4 hover:underline md:min-h-8";

/** The Tooltip needs its own Provider (there is no global one); its Trigger is itself a <button>. */
function HowCounted() {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger className={linkWord}>How is revenue counted?</TooltipTrigger>
        <TooltipContent className="max-w-xs">
          Revenue is this model&rsquo;s share of every job it went out on, including its slice of any kit or bundle price. Sub-hired units are excluded: that wasn&rsquo;t your capital.
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

interface Controls { scope: RoiScope; allTime: boolean; showCost: boolean }

function RoiControls({ value, onChange, costAvailable }: { value: Controls; onChange: (v: Controls) => void; costAvailable: boolean }) {
  const set = (patch: Partial<Controls>) => onChange({ ...value, ...patch });
  return (
    <div className="flex flex-wrap items-center gap-x-3">
      <Word on={value.scope === "earned"} onClick={() => set({ scope: "earned" })}>Completed &amp; invoiced</Word>
      <Word on={value.scope === "booked"} onClick={() => set({ scope: "booked" })}>Including booked work</Word>
      <span aria-hidden="true" className="text-faint">·</span>
      <Word on={!value.allTime} onClick={() => set({ allTime: false })}>Last 12 months</Word>
      <Word on={value.allTime} onClick={() => set({ allTime: true })}>All time</Word>
      <span className="flex-1" />
      {costAvailable ? <Word on={value.showCost} onClick={() => set({ showCost: !value.showCost })}>{value.showCost ? "Hide cost & payback" : "Show cost & payback"}</Word> : null}
      <HowCounted />
    </div>
  );
}

function CostNote({ data }: { data: ModelRoiData }) {
  const { formatCurrency } = useFormatters();
  if (data.fleetCost == null) {
    return (
      <p className="text-caption text-muted">
        {data.unitsOwned === 0
          ? "No units of this model are in the fleet, so there is no capital to measure against."
          : "Set a purchase price on this model's assets, or a default purchase price / replacement cost on the model, to see how far it is from paying for itself."}
      </p>
    );
  }
  const left = data.stillToRecover ?? 0;
  return (
    <div className="max-w-xl">
      <div className="mb-1 flex items-baseline justify-between text-table-cell">
        <span>Cost recovered</span>
        <span className="t-mono text-caption text-muted">{left > 0 ? `${formatCurrency(left, { cents: false })} to break even` : "Fully recovered"}</span>
      </div>
      <PaybackBar payback={data.payback} />
    </div>
  );
}

/**
 * The lead card (record-card kit): ONE figure, what the model earned in the window, with the per-unit share and the
 * fleet on the quiet line; payback joins it only once `Show cost & payback` is on. Never a grid of equal figures.
 */
function RoiLead({ data, costShown, window }: { data: ModelRoiData; costShown: boolean; window: string }) {
  const { formatCurrency } = useFormatters();
  const money = (n: number | null | undefined) => formatCurrency(n, { cents: false });
  const units = `${data.unitsOwned} ${data.unitsOwned === 1 ? "unit" : "units"} owned`;
  return (
    <RecordCard tone="lead">
      <CardLabel>Earned · {window}</CardLabel>
      <CardFigure>{money(data.revenue)}</CardFigure>
      <CardDetail className="mt-1">
        {data.revenuePerUnit != null ? `${money(data.revenuePerUnit)} per unit · ` : ""}{units}
        {costShown && data.fleetCost != null ? ` · ${money(data.fleetCost)} fleet cost · paid for itself ${formatPayback(data.payback)}` : ""}
      </CardDetail>
      {costShown ? <div className="mt-4"><CostNote data={data} /></div> : null}
    </RecordCard>
  );
}

function EarnedRow({ p }: { p: ModelRoiData["projects"][number] }) {
  const { formatCurrency, formatDate } = useFormatters();
  return (
    <li>
      <Link href={`/projects/${p.projectId}`} className="flex min-h-12 items-center gap-3 py-1.5 hover:bg-elev">
        <span className="t-mono min-w-14 shrink-0 whitespace-nowrap text-muted">{p.projectNumber}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-ink">{p.name}</span>
          <span className="block truncate text-caption text-muted">{p.date ? formatDate(new Date(p.date)) : "—"}</span>
        </span>
        <span className="whitespace-nowrap text-caption text-muted">{projectStatusLabel(p.status)}</span>
        <span className="t-mono tabular-nums text-ink">{formatCurrency(p.revenue, { cents: false })}</span>
      </Link>
    </li>
  );
}

function WhereItEarned({ data }: { data: ModelRoiData }) {
  const [shown, setShown] = useState(PAGE);
  const left = data.projects.length - shown;
  return (
    <section aria-label="Where it earned">
      <div className="mb-1 flex items-baseline gap-2 border-b border-line pb-1">
        <h3 className="text-card-title font-bold text-ink">Where it earned</h3>
        <span className="text-muted tabular-nums">{data.projects.length}</span>
      </div>
      {data.projects.length === 0 ? (
        <p className="py-6 text-table-cell text-muted">No revenue in this window. Widen the date range, or include booked work that hasn&rsquo;t been invoiced yet.</p>
      ) : (
        <ul className="divide-y divide-line">{data.projects.slice(0, shown).map((p) => <EarnedRow key={p.projectId} p={p} />)}</ul>
      )}
      {left > 0 ? (
        <div className="flex items-center border-t border-line pt-2 text-caption">
          <button type="button" className="ml-auto min-h-11 text-link hover:underline md:min-h-0" onClick={() => setShown((n) => n + PAGE)}>
            Show {Math.min(PAGE, left)} more · {left} left
          </button>
        </div>
      ) : null}
    </section>
  );
}

export function ModelRoiTab({ modelId }: { modelId: string }) {
  const [c, setC] = useState<Controls>({ scope: "earned", allTime: false, showCost: false });
  const window = useMemo(() => (c.allTime ? undefined : defaultRoiWindow(c.scope)), [c.allTime, c.scope]);
  const { data, isLoading } = useModelRoi(modelId, { scope: c.scope, from: window?.from, to: window?.to });
  if (isLoading || !data) return <Skeleton className="h-72 w-full" />;
  const costAvailable = !data.costRedacted;
  const costShown = costAvailable && c.showCost;
  return (
    <div className="space-y-6">
      <RoiControls value={c} onChange={setC} costAvailable={costAvailable} />
      {data.truncated ? (
        <NoticeCard>
          Partial picture: this model hit a scan limit. Revenue may be understated{costShown ? " and payback overstated" : ""}. Narrow the date range for exact figures.
        </NoticeCard>
      ) : null}
      <RoiLead data={data} costShown={costShown} window={`${c.allTime ? "all time" : "last 12 months"}${c.scope === "booked" ? ", booked work included" : ""}`} />
      <WhereItEarned data={data} />
    </div>
  );
}
