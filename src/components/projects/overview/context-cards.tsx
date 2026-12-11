"use client";
// use-client: interactive — Convex subscriptions + the job edit sheet (R-8.1.1)

import * as React from "react";
import Link from "next/link";

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { collapseRecent, type RecentSelf } from "@/lib/recent-activity";
import { useReadinessArgs } from "@/hooks/use-project-readiness";
import { useNavItems } from "@/hooks/use-nav-items";
import { useOpenJobEdit } from "@/hooks/use-open-job-edit";
import { api } from "../../../../convex/_generated/api";
import { formatCurrency, formatDate } from "@/lib/formatters";
import { timeAgo } from "@/lib/collaboration-colors";
import { rentalDatesLabel } from "@/lib/job-header";
import { projectScheduleRows, directionsHref, type ProjectContextProject } from "@/lib/project-context";
import { cn, focusRing } from "@/lib/utils";
import { OverviewTextButton, OverviewTextLink } from "./overview-parts";
import type { QuoteView } from "./quote-card";
import type { InvoicingView } from "./invoicing-card";

/**
 * When · Where · Who · Money, then Recent (approved direction A). On desktop four quiet cards in a row, each a
 * label, ONE bold value, one muted line and one link; on a phone one list of `label … value` rows (the value is the
 * link when the fact is missing, `Add venue`). Recent is folded to one line (`Recent · last change 1h ago by Mel`).
 *
 * Every other tab shows the same facts in the job rail (`project-context-rail.tsx`); which schedule rows exist and
 * whether there are directions come from `@/lib/project-context`, shared with the rail, so the two renderings can't
 * disagree about the facts (R-3.1). `Edit dates` and `Add venue` open the job edit sheet in place (`?edit=1`).
 */

interface FactProps {
  label: string;
  /** The one bold value (desktop), or what the phone row prints on the right when `phoneValue` is absent. */
  value: React.ReactNode;
  /** The value is a "not set yet" sentence: muted, not bold ink. */
  missing?: boolean;
  /** The phone row's right side, when it differs from the desktop value. */
  phoneValue?: React.ReactNode;
  sub?: React.ReactNode;
  link?: React.ReactNode;
}

function Fact({ label, value, missing, phoneValue, sub, link }: FactProps) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-4 py-3.5 max-md:border-t max-md:border-line max-md:first:border-t-0 md:flex-col md:items-stretch md:justify-start md:gap-1.5 md:rounded-[var(--r)] md:border md:border-line md:px-5 md:py-[18px]">
      <dt className="shrink-0 text-ui-text text-muted md:text-caption">{label}</dt>
      <dd className="m-0 flex min-w-0 flex-col gap-1.5">
        <span className={cn("hidden text-section-header md:block", missing ? "font-semibold text-ink-2" : "font-bold text-ink")}>{value}</span>
        <span className={cn("text-right text-card-title md:hidden", missing ? "text-ink-2" : "font-semibold text-ink")}>{phoneValue ?? value}</span>
        {sub ? <span className="hidden text-ui-text text-muted md:block">{sub}</span> : null}
        {link ? <span className="mt-1 hidden md:block">{link}</span> : null}
      </dd>
    </div>
  );
}

function scheduleLine(project: ProjectContextProject): string | null {
  const rows = projectScheduleRows(project);
  if (rows.length === 0) return null;
  return rows.map((r) => `${r.label} ${formatDate(r.date ?? null)}${r.time ? ` ${r.time}` : ""}`).join(" · ");
}

function WhenFact({ project }: { project: ProjectContextProject }) {
  const openEdit = useOpenJobEdit();
  const rental = rentalDatesLabel(project.rentalStartDate, project.rentalEndDate);
  if (!rental) {
    const set = <OverviewTextButton onClick={openEdit}>Set dates</OverviewTextButton>;
    return <Fact label="When" value="No dates yet" missing phoneValue={set} sub="Gear can't be checked without them" link={set} />;
  }
  const [range, days] = rental.split(" · ");
  const window = scheduleLine(project);
  return (
    <Fact
      label="When"
      value={range}
      sub={[days, window ?? "no separate job window"].filter(Boolean).join(" · ")}
      link={<OverviewTextButton onClick={openEdit}>Edit dates</OverviewTextButton>}
    />
  );
}

function WhereFact({ project }: { project: ProjectContextProject }) {
  const openEdit = useOpenJobEdit();
  const loc = project.location;
  if (!loc) {
    const add = <OverviewTextButton onClick={openEdit}>Add venue</OverviewTextButton>;
    return <Fact label="Where" value="No venue yet" missing phoneValue={add} sub="The docket prints it once set" link={add} />;
  }
  const directions = directionsHref(project);
  const sub = [loc.address, project.accessNote].filter(Boolean).join(" · ");
  return (
    <Fact
      label="Where"
      value={loc.name}
      sub={sub || null}
      link={
        directions ? (
          <OverviewTextLink href={directions} target="_blank" rel="noopener noreferrer">
            Directions ›
          </OverviewTextLink>
        ) : (
          <OverviewTextButton onClick={openEdit}>Edit venue</OverviewTextButton>
        )
      }
    />
  );
}

/** Crew count from the readiness read the page already holds (same args → one subscription). */
function useCrewCounts(projectId: string, orgId: string | undefined, enabled: boolean) {
  const readiness = useAuthedQuery(api.projectReadiness.forProject, useReadinessArgs(projectId, orgId, enabled));
  return readiness ? { total: readiness.crew.activeCount, unconfirmed: readiness.crew.unconfirmedCount } : null;
}

function crewWords(crew: { total: number; unconfirmed: number } | null): string | null {
  if (!crew) return null;
  if (crew.total === 0) return "no crew";
  return `crew ${crew.total}${crew.unconfirmed > 0 ? ` · ${crew.unconfirmed} unconfirmed` : " · all confirmed"}`;
}

function WhoFact({ projectId, orgId, project, onOpenLogistics }: { projectId: string; orgId: string | undefined; project: ProjectContextProject; onOpenLogistics: () => void }) {
  const crew = useCrewCounts(projectId, orgId, !project.isTemplate);
  const pms = (project.projectManagers ?? []).map((pm) => pm.user.name ?? pm.user.email);
  const pm = pms.length ? `PM ${pms.join(", ")}` : "No PM";
  const site = project.siteContactName ? `Site ${[project.siteContactName, project.siteContactPhone].filter(Boolean).join(" ")}` : null;
  const client = project.client;
  const name = client ? (
    <Link href={`/clients/${client.id}`} className={cn("rounded-sm hover:underline", focusRing)}>
      {client.name}
    </Link>
  ) : (
    "No client yet"
  );
  return (
    <Fact
      label="Who"
      value={name}
      missing={!client}
      phoneValue={client ? [client.name, pms.length ? pm : null].filter(Boolean).join(" · ") : "No client yet"}
      sub={[pm, project.isTemplate ? null : crewWords(crew), site].filter(Boolean).join(" · ")}
      link={project.isTemplate ? null : <OverviewTextButton onClick={onOpenLogistics}>Logistics ›</OverviewTextButton>}
    />
  );
}

/**
 * The money as one fact: the quote's figure (a sent quote's FROZEN total, a never-sent draft's live total, to the
 * cent), then where invoicing stands in `invoicingMoneyWords`' words. Absent, never `$0`, when there is no figure.
 */
function MoneyFact({ quote, money, onOpenFinance }: { quote: QuoteView | null; money: InvoicingView | "no-client" | null; onOpenFinance: () => void }) {
  if (!quote) return <Fact label="Money" value="…" missing sub="Loading the quote" />;
  const amount = quote.amount != null ? <span className="tabular-nums">{formatCurrency(quote.amount)}</span> : "No total yet";
  const words = money === "no-client" ? "No client to invoice yet" : money ? [money.words.line, money.words.detail].filter(Boolean).join(" · ") : null;
  const phoneWords = money === "no-client" ? "no client" : money ? money.words.line.toLowerCase() : null;
  return (
    <Fact
      label="Money"
      value={amount}
      missing={quote.amount == null}
      phoneValue={
        <>
          {amount}
          {phoneWords ? <span className="font-normal text-muted"> · {phoneWords}</span> : null}
        </>
      }
      sub={words}
      link={<OverviewTextButton onClick={onOpenFinance}>Finance ›</OverviewTextButton>}
    />
  );
}

export function OverviewFacts({
  projectId,
  orgId,
  project,
  isTemplate,
  quote,
  money,
  onOpenLogistics,
  onOpenFinance,
}: {
  projectId: string;
  orgId: string | undefined;
  project: ProjectContextProject;
  isTemplate: boolean;
  quote: QuoteView | null;
  money: InvoicingView | "no-client" | null;
  onOpenLogistics: () => void;
  onOpenFinance: () => void;
}) {
  return (
    <dl
      aria-label="When, where and who"
      // Even rows, never an orphan: four facts sit 2 × 2 until there is room for 4 across (an auto-fit
      // grid left Money alone on a second row at mid widths); a template's two facts are one row of 2.
      className={cn(
        "m-0 overflow-hidden rounded-[var(--r)] border border-line md:grid md:grid-cols-2 md:gap-4 md:overflow-visible md:rounded-none md:border-0",
        !isTemplate && "xl:grid-cols-4",
      )}
    >
      {!isTemplate && <WhenFact project={project} />}
      <WhereFact project={project} />
      <WhoFact projectId={projectId} orgId={orgId} project={project} onOpenLogistics={onOpenLogistics} />
      {!isTemplate && <MoneyFact quote={quote} money={money} onOpenFinance={onOpenFinance} />}
    </dl>
  );
}

type LogRow = { id: string; userName?: string | null; summary?: string; createdAt: string | number };

/**
 * Recent, folded to one line: `Recent · last change 1h ago by Mel ▸` with `All activity ›` beside it (desktop), or
 * `Last change 1h ago · Activity ›` (phone). Opened, the newest four lines. It is the AUDIT LOG
 * (`activityLog.recentForProject`, bounded, newest first), not the rail's Activity (the collaboration feed).
 * `All activity ›` shows only when the user can open `/activity` (the NAV's own gate), so it is never a dead link.
 * A job with no history yet shows nothing here (an idle thing is absent).
 */
export function OverviewRecent({
  projectId,
  orgId,
  self,
  onOpenDiscussion,
}: {
  projectId: string;
  orgId: string | undefined;
  /** The job's own number and name, so its lines say `the job` (`readableSummary`). */
  self?: RecentSelf;
  onOpenDiscussion?: () => void;
}) {
  // Read a few more than shown: consecutive identical rows collapse into one line (`collapseRecent`).
  const data = useAuthedQuery(api.activityLog.recentForProject, orgId ? { orgId, projectId, limit: 12 } : "skip");
  const canOpenActivity = !!useNavItems().byKey("activity");
  const items = collapseRecent((data?.items ?? []) as LogRow[], 4, self);
  if (items.length === 0) return null;
  const allHref = `/activity?entityType=project&entityId=${encodeURIComponent(projectId)}`;
  const latest = items[0].row;
  const ago = timeAgo(new Date(latest.createdAt).getTime());
  return (
    <section aria-label="Recent activity" className="flex flex-col gap-2 border-t border-line pt-3.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <details className="group min-w-0 flex-1">
          <summary className={cn("flex min-h-11 cursor-pointer list-none items-center rounded-sm text-ui-text text-muted hover:text-ink md:min-h-0 [&::-webkit-details-marker]:hidden", focusRing)}>
            <span className="max-md:hidden">
              Recent · last change {ago}
              {latest.userName ? ` by ${latest.userName}` : ""}
            </span>
            <span className="md:hidden">Last change {ago}</span>
            <span aria-hidden="true" className="ml-1 inline-block transition-transform group-open:rotate-90">▸</span>
          </summary>
          <div className="mt-2 flex flex-col gap-1">
            {items.map(({ row: log, summary, times }) => (
              <p key={log.id} className="text-table-cell text-muted">
                {log.userName ? <b className="font-semibold text-ink-2">{log.userName}</b> : null} {summary}{" "}
                <span className="text-faint">· {times > 1 ? `${times} times · ` : ""}{timeAgo(new Date(log.createdAt).getTime())}</span>
              </p>
            ))}
            {onOpenDiscussion ? (
              <span>
                <OverviewTextButton onClick={onOpenDiscussion}>Discussion ›</OverviewTextButton>
              </span>
            ) : null}
          </div>
        </details>
        {canOpenActivity ? (
          <OverviewTextLink href={allHref} aria-label="All activity" className="self-start md:self-auto">
            <span className="max-md:hidden">All activity ›</span>
            <span className="md:hidden">Activity ›</span>
          </OverviewTextLink>
        ) : null}
      </div>
    </section>
  );
}
