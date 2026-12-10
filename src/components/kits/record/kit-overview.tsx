"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { Block, Overline } from "@/components/assets/model-record/model-facts";
import { RecordChecks, type RecordCheckRow } from "@/components/assets/model-record/record-checks";
import { KitAllocationPanel } from "@/components/kits/kit-allocation-panel";
import { RecentBlock } from "@/components/people/record-overview";
import { useFormatters } from "@/components/providers/format-provider";
import type { NativeKitDetail } from "@/lib/kit-detail-reconstruct";
import { kitHeadline, kitHealth, type KitHealthRow } from "@/lib/kit-record";
import { conditionLabels, formatLabel } from "@/lib/status-labels";
import { cn } from "@/lib/utils";

/** The health rows from the kit read; the state is the server's derived state. */
function healthOf(kit: NativeKitDetail): KitHealthRow[] {
  return kitHealth({ state: kit.state, condition: kit.condition });
}

/** The kit's checks with each fix wired to the tab that owns it (or Mark complete). */
function kitCheckRows(rows: KitHealthRow[], openTab: (t: "contents" | "checks") => void, onMarkComplete?: () => void): RecordCheckRow[] {
  return rows.map((r) => {
    const fix = r.fix;
    const run = fix?.tab ? () => openTab(fix.tab!) : onMarkComplete;
    return { ...r, action: fix && run ? { label: fix.label, onSelect: run } : null };
  });
}

/** `Now`, `Condition`, `Value`: the same facts the rail prints on every other tab. Cost is absent for a `noFinancials` caller. */
function KitFacts({ kit, className }: { kit: NativeKitDetail; className?: string }) {
  const { formatCurrency, formatDate } = useFormatters();
  const b = kit.state?.booking;
  return (
    <div className={cn("grid gap-6 sm:grid-cols-3", className)}>
      <Block title="Now">
        {b ? <p>Reserved on <Link className="text-link hover:underline" href={`/projects/${b.projectId}`}><span className="t-mono">{b.projectNumber}</span> {b.projectName}</Link></p> : <p>{kit.status === "CHECKED_OUT" ? "Out on a job" : "Not on a job"}</p>}
        {b?.start != null ? <p className="text-muted">from {formatDate(new Date(b.start))}</p> : null}
      </Block>
      <Block title="Condition"><p>{conditionLabels[kit.condition] ?? formatLabel(kit.condition)}</p></Block>
      <Block title="Value">
        {kit.purchasePrice != null ? <p><b className="t-mono">{formatCurrency(kit.purchasePrice)}</b> <span className="text-muted">paid{kit.purchaseDate ? ` ${formatDate(kit.purchaseDate)}` : ""}</span></p> : <p className="text-muted">—</p>}
      </Block>
    </div>
  );
}

function Identity({ kit }: { kit: NativeKitDetail }) {
  const rows: [string, React.ReactNode][] = ([
    ["Case", [kit.caseType, kit.caseDimensions, Number(kit.weight) > 0 ? `${kit.weight} kg` : null].filter(Boolean).join(" · ")],
    ["Description", kit.description],
    ["Notes", kit.notes ? <span key="n" className="whitespace-pre-wrap">{kit.notes}</span> : null],
  ] as [string, React.ReactNode][]).filter(([, v]) => !!v);
  if (rows.length === 0) return null;
  return (
    <section aria-label="Identity">
      <Overline>Identity</Overline>
      <dl className="space-y-0.5 text-table-cell">
        {rows.map(([k, v]) => <div key={k} className="flex gap-3"><dt className="w-24 shrink-0 text-muted">{k}</dt><dd className="min-w-0 text-ink">{v}</dd></div>)}
      </dl>
    </section>
  );
}

/**
 * Overview (§9n): `Can't go out` / `Nearly ready` / `Ready to go` and what needs a look first, then
 * Now · Condition · Value, Identity, the revenue split (folded) and Recent. No rail: nothing shows twice.
 */
export function KitOverview({ kit, retired, openTab, onMarkComplete }: { kit: NativeKitDetail; retired: boolean; openTab: (t: "contents" | "checks" | "history") => void; onMarkComplete?: () => void }) {
  const rows = healthOf(kit);
  const { head, lead, blocked } = kitHeadline(rows, retired);
  return (
    <div className="space-y-8">
      <section>
        <h2 className={cn("font-display text-page-title font-extrabold leading-tight text-ink", blocked && "text-t-out")}>{head}</h2>
        <p className="mt-0.5 text-table-cell text-muted">{lead}</p>
        {retired ? null : <RecordChecks rows={kitCheckRows(rows, openTab, onMarkComplete)} />}
      </section>
      <KitFacts kit={kit} />
      <Identity kit={kit} />
      {/* The revenue split is a setting, not a fact to read at a glance: folded, closed by default (DESIGN.md, "detail is folded"). */}
      <details className="group rounded-[var(--radius)] border border-line" aria-label="Revenue split">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-ui-text font-semibold text-ink [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-4 text-muted transition-transform group-open:rotate-90" aria-hidden="true" />
          How this kit&rsquo;s revenue is split
          <span className="ml-auto text-caption font-normal text-muted">for ROI</span>
        </summary>
        <div className="border-t border-line px-4 py-3"><KitAllocationPanel kitId={kit.id} /></div>
      </details>
      <RecentBlock entityType="kit" entityId={kit.id} onHistory={() => openTab("history")} />
    </div>
  );
}

/** The context rail on every tab but Overview: the same facts and Identity, hidden on a phone. */
export function KitRail({ kit }: { kit: NativeKitDetail }) {
  return (
    <aside aria-label="Kit facts" className="hidden w-64 shrink-0 space-y-5 lg:block">
      <KitFacts kit={kit} className="grid-cols-1 sm:grid-cols-1" />
      <Identity kit={kit} />
    </aside>
  );
}
