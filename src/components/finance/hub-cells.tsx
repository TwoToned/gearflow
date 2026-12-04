import type * as React from "react";

import type { FormatConfig } from "@/lib/formatters";

import { StatusWord } from "@/components/ui/status-word";
import {
  invoiceDateLines,
  invoiceStatusLine,
  jobCellLines,
  quoteDateLines,
  quoteStatusLine,
  type InvoiceSource,
  type QuoteSource,
} from "@/lib/list-views/finance";
import type { LineRowData } from "@/lib/primitives/types";
import { cn } from "@/lib/utils";

/** The Job cell's cap: past it the name and client ellipsise (full text in the tooltip). */
const JOB_MAX = "max-w-[14rem]";

/**
 * A cell of two stacked lines: the figure/word on top, the muted detail under it (spec §9j). Each line is ONE line:
 * a date never breaks (`nowrap`), free text (a job name) ellipsises under `max` with the full text in the tooltip, so
 * the row fits a 1024px screen with its ⋯ on it.
 */
function TwoLine({ top, under, strong, max }: { top: string; under?: string; strong?: boolean; max?: string }) {
  return (
    <div className={cn("min-w-0 leading-tight", max ?? "whitespace-nowrap")} title={max ? [top, under].filter(Boolean).join(" · ") : undefined}>
      <div className={strong ? "truncate text-table-cell font-medium text-ink" : "truncate text-table-cell text-ink-2"}>{top}</div>
      {under ? <div className="truncate text-caption text-muted">{under}</div> : null}
    </div>
  );
}

function StatusCell({ row, line }: { row: LineRowData; line: string | undefined }) {
  if (!row.status) return null;
  return (
    <div className="min-w-0 whitespace-nowrap leading-tight">
      <StatusWord status={row.status} />
      {line ? <div className="pl-[13px] text-caption text-muted">{line}</div> : null}
    </div>
  );
}

/** Desktop cell overrides for a quote row: status + its line, the two-line date, the job name over its client. */
export function quoteCells(q: QuoteSource, row: LineRowData, timeZone: string | null | undefined, config: FormatConfig): Record<string, React.ReactNode> {
  const [d1, d2] = quoteDateLines(q, timeZone, config);
  const [j1, j2] = jobCellLines(q.project, false);
  return {
    status: <StatusCell row={row} line={quoteStatusLine(q)} />,
    sent: <TwoLine top={d1} under={d2} />,
    job: <TwoLine top={j1} under={j2} strong max={JOB_MAX} />,
  };
}

/** Desktop cell overrides for an invoice row: overdue days / `$X to go` under the status, the due date over the issue date. */
export function invoiceCells(i: InvoiceSource, row: LineRowData, timeZone: string | null | undefined, config: FormatConfig): Record<string, React.ReactNode> {
  const [d1, d2] = invoiceDateLines(i, timeZone, config);
  const [j1, j2] = jobCellLines(i.project, true);
  return {
    status: <StatusCell row={row} line={invoiceStatusLine(i, config)} />,
    issued: <TwoLine top={d1} under={d2} />,
    job: <TwoLine top={j1} under={j2} strong max={JOB_MAX} />,
  };
}
