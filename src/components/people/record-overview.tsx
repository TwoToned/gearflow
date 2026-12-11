"use client";

import * as React from "react";
import Link from "next/link";

import { Overline, type HealthItem } from "@/components/people/record-shell";
import { useFormatters } from "@/components/providers/format-provider";
import { collapseRecent } from "@/lib/recent-activity";
import { StatusWord } from "@/components/ui/status-word";
import { CARD_PAD_X, CardDetail, CardHeadline, CardLabel, CardTextButton, CardTextLink, CardTitle, RecordCard } from "@/components/ui/record-cards/card";
import { ChecksCard, type CheckRowData } from "@/components/ui/record-cards/checks";
import { useEntityActivityLog } from "@/hooks/use-activity-log";
import type { StatusValue } from "@/lib/primitives/types";
import { cn } from "@/lib/utils";

/**
 * The Overview building blocks every People record shares (spec §9m, prototype `ov*`): the one hero
 * (overline, headline, lead, health rows), the facts band, an `Open jobs n`-style section of linked rows,
 * Notes with its `Edit notes` / `Add a note` link, and the bounded `Recent` lines. Pages compose these;
 * none of them reads money or pay itself, so a caller who cannot see it simply passes nothing.
 */

/**
 * A text link / button that reads as a word (`History ›`, `Edit notes`): the record-card kit's own link style
 * (`CardTextLink` / `CardTextButton`, blue), so a People record's links match its check rows' fixes.
 */
export function LinkButton({ children, onClick, href, className }: { children: React.ReactNode; onClick?: () => void; href?: string; className?: string }) {
  if (href) return <CardTextLink href={href} className={className}>{children}</CardTextLink>;
  return <CardTextButton onClick={onClick} className={className}>{children}</CardTextButton>;
}

const SEVERITY = { error: "blocking", warning: "warning", neutral: "unknown" } as const;

/**
 * Health rows (the page's own derivation: only what needs a look) on the kit's checks card, each row the button to
 * its fix. `summary` is the quiet tally (`2 of 3 checks clear`) where the page counts its checks.
 */
export function HealthChecks({ items, title = "Needs a look", summary }: { items: HealthItem[]; title?: string; summary?: string }) {
  const rows: CheckRowData[] = items.map((i) => ({
    id: i.key,
    severity: SEVERITY[i.tone ?? "neutral"],
    title: i.text,
    actionLabel: i.action?.label,
    onAction: i.action?.onSelect,
  }));
  return <ChecksCard label="Health" title={title} summary={summary} rows={rows} />;
}

/**
 * The Overview's top on the record-card kit (record cards, 2026-12-11): the lead card says where the record is
 * (overline, headline, lead; `media` puts a crew member's photo beside it), and what needs a look is a checks card
 * under it. Nothing to sort = no checks card, and the lead says `allClear`.
 */
export function OverviewHero({
  overline, headline, lead, items, allClear, media,
}: { overline: string; headline: React.ReactNode; lead?: React.ReactNode; items: HealthItem[]; allClear: string; media?: React.ReactNode }) {
  return (
    <>
      <RecordCard tone="lead" aria-label="Summary" className="flex items-start gap-4">
        {media ? <div className="shrink-0">{media}</div> : null}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <CardLabel>{overline}</CardLabel>
          <CardHeadline>{headline}</CardHeadline>
          {lead ? <CardDetail>{lead}</CardDetail> : null}
          {items.length === 0 ? <p className="text-table-cell text-muted">{allClear}</p> : null}
        </div>
      </RecordCard>
      {items.length ? <HealthChecks items={items} /> : null}
    </>
  );
}

/** The facts band under the hero: small cards side by side, stacked on a phone. */
export function FactsBand({ children, className }: { children: React.ReactNode; className?: string }) {
  return <section className={cn("grid gap-3 md:grid-cols-[repeat(auto-fit,minmax(220px,1fr))] md:gap-4", className)}>{children}</section>;
}

/** A card in the facts band: its title, free content, then quiet links at the foot. */
export function Column({ title, children, links }: { title: string; children: React.ReactNode; links?: React.ReactNode }) {
  return (
    <RecordCard aria-label={title} className="flex flex-col gap-1.5">
      <CardTitle>{title}</CardTitle>
      <div className="space-y-1 text-table-cell">{children}</div>
      {links ? <div className="mt-auto flex flex-wrap gap-x-4">{links}</div> : null}
    </RecordCard>
  );
}

interface OverviewRow {
  id: string;
  title: string;
  /** The mono id before the title (`#2341`, `SH-0012`). */
  code?: string;
  meta?: (string | null | undefined | false)[];
  status?: StatusValue;
  amount?: string | null;
  href: string;
}

/** `Open jobs 3 · All 14 jobs ›` and its linked rows (the Overview's one list section), as one flush card. */
export function OverviewRows({
  title, count, rows, empty, action,
}: { title: string; count: number; rows: OverviewRow[]; empty: React.ReactNode; action?: React.ReactNode }) {
  return (
    <RecordCard flush aria-label={title}>
      <div className={cn("flex items-baseline gap-2 py-3", CARD_PAD_X)}>
        <CardTitle as="h3">{title}</CardTitle>
        <span className="t-mono text-muted">{count}</span>
        <span className="ml-auto">{action}</span>
      </div>
      {rows.length === 0 ? (
        <p className={cn("border-t border-line py-2.5 text-table-cell text-muted", CARD_PAD_X)}>{empty}</p>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={r.href} className={cn("flex min-h-11 items-center gap-3 py-1.5 hover:bg-paper-2/60", CARD_PAD_X)}>
                {r.code ? <span className="t-mono min-w-16 shrink-0 whitespace-nowrap text-ink-2">{r.code}</span> : null}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ui-text text-ink">{r.title}</span>
                  {r.meta?.some(Boolean) ? <span className="block truncate text-caption text-muted">{r.meta.filter(Boolean).join(" · ")}</span> : null}
                </span>
                {r.status ? <StatusWord status={r.status} /> : null}
                {r.amount ? <span className="t-mono shrink-0 text-ink">{r.amount}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </RecordCard>
  );
}

/** Notes text and the one link beside it: `Edit notes` (or `Add a note` when empty). */
export function NotesBlock({
  notes, canEdit, onEdit, editor,
}: { notes?: string | null; canEdit: boolean; onEdit: () => void; editor?: React.ReactNode }) {
  return (
    <RecordCard aria-label="Notes" className="flex flex-col gap-1.5">
      <CardTitle>Notes</CardTitle>
      {editor ?? (
        <>
          {notes ? <p className="max-w-prose whitespace-pre-wrap text-table-cell text-ink-2">{notes}</p> : <p className="text-table-cell text-muted">No notes yet.</p>}
          {canEdit ? <LinkButton className="self-start" onClick={onEdit}>{notes ? "Edit notes" : "Add a note"}</LinkButton> : null}
        </>
      )}
    </RecordCard>
  );
}

/** The newest four audit rows for the record (bounded by the read's `limit`), then `History ›`. */
/**
 * `Recent`: the newest audit rows as muted lines (`Peter Created client … · 7 May 2026`), then `History ›` when the
 * record has a History tab. THE Recent on every record Overview and rail (people, model, kit, location): never badges.
 */
export function RecentBlock({ entityType, entityId, onHistory, limit = 4, card = false }: { entityType: string; entityId: string; onHistory?: () => void; limit?: number; card?: boolean }) {
  const { formatDate } = useFormatters();
  // Read a few more than shown: consecutive identical rows collapse into one line (`collapseRecent`).
  const { data } = useEntityActivityLog(entityType, entityId, limit * 3);
  const items = collapseRecent((data?.items ?? []) as { id: string; summary?: string; userName?: string; createdAt?: string }[], limit);
  const body = (
    <>
      {items.length === 0 ? (
        <p className="text-table-cell text-muted">Nothing yet.</p>
      ) : (
        <ul className="space-y-0.5 text-table-cell text-muted">
          {items.map(({ row: e, summary, times }) => (
            <li key={e.id}>
              <b className="font-semibold text-ink-2">{(e.userName ?? "").split(" ")[0]}</b> {summary}
              {times > 1 ? <span className="text-faint"> · {times} times</span> : null}
              {e.createdAt ? <span className="text-faint"> · {formatDate(e.createdAt)}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </>
  );
  // On an Overview Recent is a kit card (record cards, 2026-12-11) with `History ›` as its quiet link; a rail keeps the overline.
  if (card) {
    return (
      <RecordCard aria-label="Recent" className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <CardTitle>Recent</CardTitle>
          {onHistory ? <CardTextButton onClick={onHistory}>History ›</CardTextButton> : null}
        </div>
        {body}
      </RecordCard>
    );
  }
  return (
    <section aria-label="Recent">
      <Overline>Recent</Overline>
      {body}
      {onHistory ? <LinkButton onClick={onHistory}>History ›</LinkButton> : null}
    </section>
  );
}

/** The two-up lower band (Notes 2/3, a side column 1/3). */
export function LowerBand({ children }: { children: React.ReactNode }) {
  return <section className="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] md:gap-4">{children}</section>;
}

/** A quiet right-rail block: an overline, lines, optional links. Every record's rail is built from these. */
export function RailBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="mb-5">
      <Overline>{title}</Overline>
      <div className="space-y-1">{children}</div>
    </section>
  );
}

/** A label / value line for a rail or column; a blank value is omitted. */
export function Line({ label, children }: { label?: string; children: React.ReactNode }) {
  if (children == null || children === "" || children === false) return null;
  return label ? (
    <div className="flex gap-3">
      <span className="w-24 shrink-0 text-muted">{label}</span>
      <span className="min-w-0 break-words text-ink">{children}</span>
    </div>
  ) : (
    <div className="text-ink">{children}</div>
  );
}
