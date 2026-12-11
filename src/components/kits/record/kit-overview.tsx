"use client";

import type * as React from "react";
import Link from "next/link";

import { RecordChecksCard, type RecordCheckRow } from "@/components/assets/model-record/record-checks";
import { CardDetail, CardFold, CardHeadline, CardLabel, CardStack, CardTextLink, CardWithVerbs, RecordCard } from "@/components/ui/record-cards/card";
import { DetailCard, FactCard, FactGrid, RailFact, type DetailRow } from "@/components/ui/record-cards/facts";
import { KitAllocationPanel } from "@/components/kits/kit-allocation-panel";
import { RecentBlock } from "@/components/people/record-overview";
import { useFormatters } from "@/components/providers/format-provider";
import type { NativeKitDetail } from "@/lib/kit-detail-reconstruct";
import { kitHeadline, kitHealth, type KitHealthRow } from "@/lib/kit-record";
import { conditionLabels, formatLabel } from "@/lib/status-labels";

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

interface KitFact { label: string; value: React.ReactNode; sub?: React.ReactNode; missing?: boolean }

/** Where the kit is: reserved on a job (the server's derived state), out, or not on a job. */
function useKitNow(kit: NativeKitDetail): { headline: string; detail: string | null; job: { projectId: string } | null } {
  const { formatDate } = useFormatters();
  const b = kit.state?.booking;
  if (b) return { headline: `Reserved on ${b.projectNumber} ${b.projectName}`, detail: b.start != null ? `from ${formatDate(new Date(b.start))}` : null, job: { projectId: b.projectId } };
  return { headline: kit.status === "CHECKED_OUT" ? "Out on a job" : "Not on a job", detail: null, job: null };
}

/** `Condition` and `Value`: the facts the Overview's cards and the rail both print. Cost is absent for a `noFinancials` caller. */
function useKitFacts(kit: NativeKitDetail): KitFact[] {
  const { formatCurrency, formatDate } = useFormatters();
  return [
    { label: "Condition", value: conditionLabels[kit.condition] ?? formatLabel(kit.condition) },
    kit.purchasePrice != null
      ? { label: "Value", value: <span className="t-data">{formatCurrency(kit.purchasePrice, { cents: "whenNeeded" })}</span>, sub: `paid${kit.purchaseDate ? ` ${formatDate(kit.purchaseDate)}` : ""}` }
      : { label: "Value", value: "No value yet", missing: true },
  ];
}

/** Case, description and notes: the Identity card on Overview and the rail's last lines. */
function identityOf(kit: NativeKitDetail): DetailRow[] {
  return [
    { label: "Case", value: [kit.caseType, kit.caseDimensions, Number(kit.weight) > 0 ? `${kit.weight} kg` : null].filter(Boolean).join(" · ") },
    { label: "Description", value: kit.description },
    { label: "Notes", value: kit.notes ? <span className="whitespace-pre-wrap">{kit.notes}</span> : null },
  ];
}

/** The lead card: where the kit is in one sentence, with the one quiet way to the job it names. Retired says only that. */
function NowCard({ kit, retired }: { kit: NativeKitDetail; retired: boolean }) {
  const now = useKitNow(kit);
  if (retired) {
    return (
      <RecordCard tone="lead" aria-label="Where this kit is">
        <CardLabel>Now</CardLabel>
        <CardHeadline tone="text-muted">Retired</CardHeadline>
        <CardDetail>Hidden from the register and every picker. The record is kept.</CardDetail>
      </RecordCard>
    );
  }
  return (
    <RecordCard tone="lead" aria-label="Where this kit is">
      <CardWithVerbs verbs={now.job ? <CardTextLink href={`/projects/${now.job.projectId}`}>Open the job ›</CardTextLink> : null}>
        <CardLabel>Now</CardLabel>
        <CardHeadline>{now.headline}</CardHeadline>
        {now.detail ? <CardDetail>{now.detail}</CardDetail> : null}
      </CardWithVerbs>
    </RecordCard>
  );
}

/**
 * Overview on the record-card kit (record cards, 2026-12-11): the Now card, the checks card (`Can't go out` /
 * `Nearly ready` / `Ready to go` from `kitHealth`, failing rows linking to their fix, the clear ones folded), then
 * Condition · Value as fact cards, Identity, the revenue split (folded) and Recent. No rail: nothing shows twice.
 */
export function KitOverview({ kit, retired, openTab, onMarkComplete }: { kit: NativeKitDetail; retired: boolean; openTab: (t: "contents" | "checks" | "history") => void; onMarkComplete?: () => void }) {
  const rows = healthOf(kit);
  const verdict = kitHeadline(rows, retired);
  const facts = useKitFacts(kit);
  return (
    <CardStack className="max-w-[1080px]">
      <NowCard kit={kit} retired={retired} />
      {retired ? null : <RecordChecksCard {...verdict} rows={kitCheckRows(rows, openTab, onMarkComplete)} />}
      <FactGrid columns={2} label="Facts">
        {facts.map((f) => <FactCard key={f.label} label={f.label} value={f.value} sub={f.sub} missing={f.missing} />)}
      </FactGrid>
      <DetailCard title="Identity" rows={identityOf(kit)} />
      {/* The revenue split is a setting, not a fact to read at a glance: folded, closed by default (DESIGN.md, "detail is folded"). */}
      <RecordCard flush aria-label="Revenue split">
        <CardFold summary={<><span className="font-semibold text-ink">How this kit&rsquo;s revenue is split</span><span className="ml-2">for ROI</span></>}>
          <div className="border-t border-line px-4 py-3 md:px-5"><KitAllocationPanel kitId={kit.id} /></div>
        </CardFold>
      </RecordCard>
      <RecentBlock card entityType="kit" entityId={kit.id} onHistory={() => openTab("history")} />
    </CardStack>
  );
}

/** The context rail on every tab but Overview: Now, the same facts and Identity, hidden on a phone. */
export function KitRail({ kit }: { kit: NativeKitDetail }) {
  const now = useKitNow(kit);
  const facts = useKitFacts(kit);
  return (
    <aside aria-label="Kit facts" className="hidden w-64 shrink-0 space-y-4 lg:block">
      <RailFact label="Now">
        <p>{now.job ? <Link className="text-link hover:underline" href={`/projects/${now.job.projectId}`}>{now.headline}</Link> : now.headline}</p>
        {now.detail ? <p className="text-muted">{now.detail}</p> : null}
      </RailFact>
      {facts.map((f) => (
        <RailFact key={f.label} label={f.label}>
          <p className={f.missing ? "text-muted" : undefined}>{f.value}</p>
          {f.sub ? <p className="text-muted">{f.sub}</p> : null}
        </RailFact>
      ))}
      {identityOf(kit).filter((r) => r.value).map((r) => <RailFact key={r.label} label={r.label}><p>{r.value}</p></RailFact>)}
    </aside>
  );
}
