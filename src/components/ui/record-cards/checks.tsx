"use client";
// use-client: interactive — the `and n more` expand state (R-8.1.1)

import * as React from "react";
import { ChevronRight } from "lucide-react";

import { cn, focusRing } from "@/lib/utils";
import { CARD_PAD_X, CardFold, RecordCard } from "./card";

/**
 * The kit's checks card: a title with its count word (`Before the gear leaves · 1 to sort`, `Nearly ready · 2 to
 * sort`), every failing check as a row whose whole width is the button to its fix, `and n more ›` past the first
 * three, and the clear checks folded under `n checks clear ▸`. Purely presentational: the caller derives the rows
 * (the job's `readinessVerdict`, the asset's `assetHealth()`), so each page keeps its one rule and this renders it.
 * `unknown` sits with the things to sort and never counts as clear.
 */
type CheckSeverity = "blocking" | "warning" | "unknown" | "pass";

export interface CheckRowData {
  id: string;
  severity: CheckSeverity;
  title: React.ReactNode;
  detail?: React.ReactNode;
  /** The fix's word on the right (`Open Packing`, `Schedule`). */
  actionLabel?: string;
  /** Opens the surface that owns the fix; a row with none still reads, it just isn't a button. */
  onAction?: () => void;
}

const DOT: Record<CheckSeverity, string> = {
  blocking: "bg-action-red",
  warning: "bg-warn",
  unknown: "border-[1.5px] border-dashed border-muted",
  pass: "bg-ok",
};

/** How many failing rows show before `and n more ›`. */
const VISIBLE_ROWS = 3;

/**
 * One failing check: dot, finding, and its fix word on the right (the whole row is the button, so a phone taps
 * anywhere on it). `bare` drops the card padding (the job rail's drawer lists them outside a card).
 */
export function CheckRow({ row, bare = false }: { row: CheckRowData; bare?: boolean }) {
  return (
    <li className="border-t border-line">
      <button
        type="button"
        disabled={!row.onAction}
        onClick={row.onAction}
        className={cn("flex min-h-11 w-full items-center gap-3 text-left text-ink md:min-h-9", bare ? "py-2 text-table-cell" : cn(CARD_PAD_X, "py-2.5 text-ui-text"), focusRing)}
      >
        <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", DOT[row.severity])} />
        <span className="min-w-0 flex-1">
          {row.title}
          {row.detail ? <span className="text-muted"> · {row.detail}</span> : null}
        </span>
        {row.actionLabel && row.onAction ? (
          <span className={cn("inline-flex shrink-0 items-center gap-0.5", bare ? "text-caption text-muted" : "text-table-cell text-muted md:text-link")}>
            <span className={cn(!bare && "max-md:sr-only")}>{row.actionLabel}</span>
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </span>
        ) : null}
      </button>
    </li>
  );
}

function FailingRows({ rows }: { rows: CheckRowData[] }) {
  const [expanded, setExpanded] = React.useState(false);
  if (rows.length === 0) return null;
  const shown = expanded ? rows : rows.slice(0, VISIBLE_ROWS);
  const more = rows.length - shown.length;
  return (
    <ul aria-label="Things to sort">
      {shown.map((r) => (
        <CheckRow key={r.id} row={r} />
      ))}
      {more > 0 || (expanded && rows.length > VISIBLE_ROWS) ? (
        <li className="border-t border-line">
          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            className={cn("flex min-h-11 w-full items-center text-left text-table-cell text-muted hover:text-ink md:min-h-9", CARD_PAD_X, focusRing)}
          >
            {more > 0 ? `and ${more} more ›` : "show fewer"}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/** `6 checks clear ▸`: what passed, folded (detail is folded, not deleted). */
function ClearChecks({ rows }: { rows: CheckRowData[] }) {
  if (rows.length === 0) return null;
  return (
    <CardFold className="border-t border-line" summary={`${rows.length} ${rows.length === 1 ? "check" : "checks"} clear`}>
      <ul aria-label="Checks clear" className={cn("pb-2.5", CARD_PAD_X)}>
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 py-1 text-table-cell text-muted">
            <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", DOT.pass)} />
            {r.title}
          </li>
        ))}
      </ul>
    </CardFold>
  );
}

/** The head's count word: red when one blocks, amber while anything is left, green when all clear. */
function checksCountWord(rows: CheckRowData[]): { text: string; tone: string } {
  const failing = rows.filter((r) => r.severity !== "pass");
  if (failing.length === 0) return { text: "all clear", tone: "text-ok" };
  return { text: `${failing.length} to sort`, tone: failing.some((r) => r.severity === "blocking") ? "text-t-out" : "text-warn" };
}

/**
 * The checks card. `title` names it (`Before the gear leaves`), `word` is its count word (default: derived from the
 * rows), `summary` the desktop's quiet right-hand tally (`6 of 7 ready`). Rows still loading: pass `rows={null}`
 * and the card says `loading` instead of claiming anything is clear.
 */
export function ChecksCard({
  title,
  word,
  summary,
  rows,
  loading = "Checking…",
  label = "Checks",
}: {
  title: React.ReactNode;
  word?: { text: string; tone: string } | null;
  summary?: React.ReactNode;
  rows: CheckRowData[] | null;
  loading?: string;
  /** The card's accessible name. */
  label?: string;
}) {
  const count = word === undefined ? (rows ? checksCountWord(rows) : null) : word;
  return (
    <RecordCard tone="inset" flush aria-label={label}>
      <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3", CARD_PAD_X)}>
        <h2 className="text-card-title font-bold text-ink">
          {title}
          {count ? (
            <>
              {" · "}
              <span className={count.tone}>{count.text}</span>
            </>
          ) : null}
        </h2>
        {summary ? <span className="font-mono text-caption tabular-nums text-muted max-md:hidden">{summary}</span> : null}
      </div>
      {rows ? (
        <>
          <FailingRows rows={rows.filter((r) => r.severity !== "pass")} />
          <ClearChecks rows={rows.filter((r) => r.severity === "pass")} />
        </>
      ) : (
        <p className={cn("border-t border-line py-2.5 text-table-cell text-muted", CARD_PAD_X)}>{loading}</p>
      )}
    </RecordCard>
  );
}
