"use client";

import * as React from "react";
import Link from "next/link";

import { HealthRows, Overline, type HealthItem } from "@/components/people/record-shell";
import { useFormatters } from "@/components/providers/format-provider";
import { collapseRecent } from "@/lib/recent-activity";
import { StatusWord } from "@/components/ui/status-word";
import { CardTextButton, CardTitle, RecordCard } from "@/components/ui/record-cards/card";
import { useEntityActivityLog } from "@/hooks/use-activity-log";
import type { StatusValue } from "@/lib/primitives/types";
import { cn } from "@/lib/utils";

/**
 * The Overview building blocks every People record shares (spec §9m, prototype `ov*`): the one hero
 * (overline, headline, lead, health rows), the facts band, an `Open jobs n`-style section of linked rows,
 * Notes with its `Edit notes` / `Add a note` link, and the bounded `Recent` lines. Pages compose these;
 * none of them reads money or pay itself, so a caller who cannot see it simply passes nothing.
 */

/** A muted text link / button that reads as a word (`History ›`, `Edit notes`). */
export function LinkButton({ children, onClick, href, className }: { children: React.ReactNode; onClick?: () => void; href?: string; className?: string }) {
  const cls = cn("min-h-9 text-table-cell text-muted hover:text-ink", className);
  if (href) return <Link href={href} className={cn(cls, "inline-flex items-center")}>{children}</Link>;
  return <button type="button" onClick={onClick} className={cls}>{children}</button>;
}

export function OverviewHero({
  overline, headline, lead, items, allClear,
}: { overline: string; headline: React.ReactNode; lead?: React.ReactNode; items: HealthItem[]; allClear: string }) {
  return (
    <section aria-label="Summary" className="flex flex-col gap-3">
      <div>
        <Overline>{overline}</Overline>
        <p className="font-display text-page-title font-extrabold leading-tight text-ink">{headline}</p>
        {lead ? <p className="mt-0.5 text-table-cell text-muted">{lead}</p> : null}
      </div>
      <HealthRows items={items} allClear={allClear} />
    </section>
  );
}

/** The three-column facts band under the hero. */
export function FactsBand({ children, className }: { children: React.ReactNode; className?: string }) {
  return <section className={cn("grid gap-8 md:grid-cols-3", className)}>{children}</section>;
}

/** A column in the facts band: an overline, free content, then quiet links. */
export function Column({ title, children, links }: { title: string; children: React.ReactNode; links?: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <Overline>{title}</Overline>
      <div className="space-y-1 text-table-cell">{children}</div>
      {links ? <div className="mt-1 flex flex-wrap gap-x-4">{links}</div> : null}
    </section>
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

/** `Open jobs 3 · All 14 jobs ›` and its linked rows (the Overview's one list section). */
export function OverviewRows({
  title, count, rows, empty, action,
}: { title: string; count: number; rows: OverviewRow[]; empty: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="mb-1 flex items-baseline gap-2">
        <h3 className="text-ui-text font-semibold text-ink">{title}</h3>
        <span className="t-mono text-muted">{count}</span>
        <span className="ml-auto">{action}</span>
      </div>
      {rows.length === 0 ? (
        <p className="border-t border-line py-3 text-table-cell text-muted">{empty}</p>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={r.href} className="flex min-h-11 items-center gap-3 py-1.5 hover:bg-paper-2/60">
                {r.code ? <span className="t-mono min-w-16 shrink-0 whitespace-nowrap text-ink-2">{r.code}</span> : null}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-table-cell text-ink">{r.title}</span>
                  {r.meta?.some(Boolean) ? <span className="block truncate text-caption text-muted">{r.meta.filter(Boolean).join(" · ")}</span> : null}
                </span>
                {r.status ? <StatusWord status={r.status} /> : null}
                {r.amount ? <span className="t-mono shrink-0 text-ink">{r.amount}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Notes text and the one link beside it: `Edit notes` (or `Add a note` when empty). */
export function NotesBlock({
  notes, canEdit, onEdit, editor,
}: { notes?: string | null; canEdit: boolean; onEdit: () => void; editor?: React.ReactNode }) {
  return (
    <section aria-label="Notes">
      <Overline>Notes</Overline>
      {editor ?? (
        <>
          {notes ? <p className="max-w-prose whitespace-pre-wrap text-table-cell text-ink-2">{notes}</p> : <p className="text-table-cell text-muted">No notes yet.</p>}
          {canEdit ? <LinkButton onClick={onEdit}>{notes ? "Edit notes" : "Add a note"}</LinkButton> : null}
        </>
      )}
    </section>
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
  return <section className="grid gap-8 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">{children}</section>;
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
