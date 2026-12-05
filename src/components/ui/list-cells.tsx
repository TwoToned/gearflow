import * as React from "react";
import Link from "next/link";

import { factText } from "@/lib/primitives/facts";
import type { LineRowData } from "@/lib/primitives/types";
import { intentStyles, type ColorIntent } from "@/lib/status-colors";
import { cn } from "@/lib/utils";

/**
 * Desktop cell bodies the list prototypes print and a plain `Fact` cannot (a tone, mono, a second
 * line). Used through `LineRowData.cells`; the phone folds the row's `facts` instead, so every cell
 * built here has a text twin in `facts`. Colour comes only from `intentStyles` (never a literal).
 */

/** A word in a status colour (`7d overdue`, `Needs repair`); `neutral` is the muted ink. One line, always: a short word never breaks. */
export function ToneText({
  tone = "neutral",
  mono,
  bold,
  children,
  className,
}: {
  tone?: ColorIntent;
  mono?: boolean;
  bold?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      data-tone={tone}
      className={cn(
        "whitespace-nowrap text-table-cell",
        tone === "neutral" ? "text-ink-2" : intentStyles[tone].text,
        mono && "font-mono tabular-nums",
        bold && "font-medium",
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * Long free text (a location, a job name) on ONE line, ellipsised past `max` (a Tailwind max-width class), with the
 * full text as its tooltip. The cap is what keeps the table column from growing with the text; without it the cell
 * would wrap to three lines instead.
 */
export function OneLineText({ text, max = "max-w-[12rem]", mono, className }: { text: string; max?: string; mono?: boolean; className?: string }) {
  return (
    <span title={text} className={cn("block truncate text-table-cell text-ink-2", max, mono && "font-mono tabular-nums", className)}>
      {text}
    </span>
  );
}

/** A cell with a second muted line under the main text (`Warehouse A` over `Shelf 3`); each line truncates under `max`. */
export function TwoLineCell({ first, second, strong, max, title }: { first: React.ReactNode; second?: React.ReactNode; strong?: boolean; max?: string; title?: string }) {
  return (
    <span title={title} className={cn("flex min-w-0 flex-col leading-tight", max)}>
      <span className={cn("truncate text-table-cell", strong ? "font-medium text-ink" : "text-ink-2")}>{first}</span>
      {second ? <span className="truncate text-caption text-muted">{second}</span> : null}
    </span>
  );
}

/** `#2341 Hilton gala`: a mono job number and a truncated name, one link to the job (A9). */
export function JobLink({ id, number, name }: { id: string; number: string; name?: string }) {
  return (
    <Link
      href={`/projects/${id}`}
      onClick={(e) => e.stopPropagation()}
      className="inline-flex min-w-0 max-w-[16rem] items-baseline gap-1.5 text-table-cell text-ink-2 hover:text-ink hover:underline"
    >
      <span className="font-mono tabular-nums">#{number}</span>
      {name ? <span className="truncate">{name}</span> : null}
    </Link>
  );
}

/** The share of a thing used, past which the bar turns amber (the prototype's `.bar.hi`). */
const FILL_WARN_PCT = 85;

/**
 * `412 / 600` in mono over a 56px fill bar (amber past 85%): the Locations capacity cell. A null (or zero)
 * capacity prints a dash. The phone folds the row's text fact instead.
 */
export function FillBar({ used, capacity }: { used: number; capacity: number | null }) {
  if (capacity == null || capacity <= 0) return <span className="text-table-cell text-muted">—</span>;
  const pct = Math.min(100, Math.round((100 * used) / capacity));
  return (
    <span className="inline-flex items-center justify-end gap-2" data-testid="fill-bar">
      <span className="font-mono text-table-cell tabular-nums text-ink-2">{used} / {capacity}</span>
      <span className="h-1.5 w-14 overflow-hidden rounded-full bg-line-2" role="presentation">
        <span className={cn("block h-full rounded-full", pct > FILL_WARN_PCT ? "bg-amber" : "bg-ink-2")} style={{ width: `${pct}%` }} />
      </span>
    </span>
  );
}

/** True when a fact has something to print (a dash is the empty cell's own text). */
function printable(text: string): boolean {
  return text !== "" && text !== "—";
}

/** Desktop cell overrides that print free-text facts (a job, a place) on one ellipsised line (`OneLineText`). */
export function oneLineCells(row: LineRowData, ids: readonly string[]): Record<string, React.ReactNode> {
  const out: Record<string, React.ReactNode> = {};
  for (const id of ids) {
    const fact = row.facts[id];
    const text = fact ? factText(fact) : "";
    if (printable(text)) out[id] = <OneLineText text={text} />;
  }
  return out;
}
