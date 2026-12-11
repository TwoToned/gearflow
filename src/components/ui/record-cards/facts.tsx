import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * The kit's fact cards: each fact once, in a small card on desktop (a muted label, ONE bold value, one muted line,
 * one quiet link), and on a phone one `label … value` list inside a single card (the job Overview's grammar). A
 * missing fact is a muted `No x yet` with its fix as the link (`phoneValue` puts the fix on the phone row), never a
 * dash. A fact with nothing to say is not rendered at all: the caller leaves it out.
 */
export interface FactCardProps {
  label: string;
  /** The one bold value (desktop), or what the phone row prints on the right when `phoneValue` is absent. */
  value: React.ReactNode;
  /** The value is a "not set yet" sentence: muted, not bold ink. */
  missing?: boolean;
  /** The phone row's right side, when it differs from the desktop value. */
  phoneValue?: React.ReactNode;
  /** One muted line under the value (desktop only: the phone row keeps the value alone). */
  sub?: React.ReactNode;
  /** The fact's one quiet link (desktop only). */
  link?: React.ReactNode;
}

export function FactCard({ label, value, missing, phoneValue, sub, link }: FactCardProps) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-4 py-3 max-md:border-t max-md:border-line max-md:first:border-t-0 md:flex-col md:items-stretch md:justify-start md:gap-1 md:rounded-[var(--r)] md:border md:border-line md:bg-card md:px-4 md:py-3.5">
      <dt className="shrink-0 text-ui-text text-muted md:text-caption">{label}</dt>
      <dd className="m-0 flex min-w-0 flex-col gap-1">
        <span className={cn("hidden min-w-0 break-words text-card-title md:block", missing ? "font-semibold text-ink-2" : "font-bold text-ink")}>{value}</span>
        <span className={cn("min-w-0 break-words text-right text-ui-text md:hidden", missing ? "text-ink-2" : "font-semibold text-ink")}>{phoneValue ?? value}</span>
        {sub ? <span className="hidden text-table-cell text-muted md:block">{sub}</span> : null}
        {link ? <span className="mt-0.5 hidden md:block">{link}</span> : null}
      </dd>
    </div>
  );
}

// Literal class strings so Tailwind sees them. Even rows, never an orphan: four facts sit 2 × 2 until there is room
// for 4 across; three sit in a row from `lg`.
const COLS: Record<number, string> = {
  1: "md:grid-cols-1",
  2: "md:grid-cols-2",
  3: "md:grid-cols-2 lg:grid-cols-3",
  4: "md:grid-cols-2 xl:grid-cols-4",
};

/**
 * The facts' grid: on a phone one bordered list, on desktop a grid of small cards. `columns` is how many sit in a
 * row at full width (the count of facts, usually).
 */
export function FactGrid({ columns, label, className, children }: { columns: 1 | 2 | 3 | 4; label: string; className?: string; children: React.ReactNode }) {
  return (
    <dl
      aria-label={label}
      className={cn("m-0 overflow-hidden rounded-[var(--r)] border border-line bg-card md:grid md:gap-3 md:overflow-visible md:rounded-none md:border-0 md:bg-transparent", COLS[columns], className)}
    >
      {children}
    </dl>
  );
}
