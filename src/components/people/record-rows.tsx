"use client";

import * as React from "react";

import { BulkBar } from "@/components/ui/bulk-bar";
import { Button } from "@/components/ui/button";
import { LineRowList, visibleRowIds } from "@/components/ui/line-row";
import { useRecordBulkSignal } from "@/components/people/record-shell-context";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { ActionMenuSpec, BulkAction, FactColumn, LineRowData, StatusValue } from "@/lib/primitives/types";
import { cn } from "@/lib/utils";

/**
 * The record list tab (spec §4.1 / §9m, audit P1): ONE renderer over `LineRowList`, so every record's
 * list tab shares what a list page has: a select-page header, filter WORDS with counts, a row ⋯ built by a
 * `src/lib/row-actions` builder (`menu`), a `BulkBar` when `bulk` is given (an existing write backs each verb),
 * a footer (`footer`, else `n nouns`) and `Show 25 more · n left`. Maintenance, Test & tag and Category records
 * use it with none of the optional props and get the same calm list.
 */
export interface RecordRow {
  id: string;
  title: string;
  href?: string;
  /** Muted parts after the title, joined with ` · `; blanks are dropped. */
  meta?: (string | number | null | undefined | false)[];
  status?: StatusValue;
  /** A money amount for the right column; `null` is blank, never $0. Absent = the list has no amount column. */
  amount?: number | null;
  /** Free right-hand text column (hours, a date). Needs `RecordRowsProps.valueHeader`. */
  value?: string;
  /** Legacy: an inline control after the row (an `ActionMenu`). New rows pass `menu`. */
  trailing?: React.ReactNode;
  /** The row ⋯: an `ActionMenuSpec` from a `src/lib/row-actions` builder (absent-not-disabled). */
  menu?: ActionMenuSpec;
  /** Which of the list's `words` this row belongs to (every row is in `All`). */
  words?: string[];
  /** `false` = no checkbox (a derived row the bulk verbs must never touch). Default: selectable only when `bulk` is given. */
  selectable?: boolean;
}

export interface RecordWord {
  key: string;
  label: string;
}

export interface RecordRowsProps {
  rows: RecordRow[];
  empty: string;
  /** Singular noun: "job". */
  noun: string;
  /** Filter words after `All`; a row matches a word by listing its key in `row.words`. */
  words?: RecordWord[];
  /** Header over the value column; also turns the column on. */
  valueHeader?: string;
  /** Header over the amount column (default `Amount`). */
  amountHeader?: string;
  /** Header over the title column. */
  itemHeader?: string;
  /** Verbs for the ticked rows (ids in list order); each is backed by an existing write. Absent = no checkboxes. */
  bulk?: (ids: string[]) => BulkAction[];
  bulkNoun?: string;
  /** A footer for what is shown after the word filter, in place of `n nouns` (totals, hours, outstanding). */
  footer?: React.ReactNode | ((visible: RecordRow[]) => React.ReactNode);
  /** The tab's own action (`+ New order`, `+ Add contact`), right of the words. */
  action?: { label: string; onSelect: () => void };
  /** Quiet links beside the action (`Export CSV`). */
  tools?: React.ReactNode;
  pageSize?: number;
}

const DEFAULT_PAGE = 25;
const pluralNoun = (noun: string, n: number) => (n === 1 ? noun : `${noun}s`);

/** The word filter: `All 14 · Open 3 · Completed 11`, plain buttons that read as words. */
function Words({ words, counts, value, onChange }: { words: RecordWord[]; counts: Record<string, number>; value: string; onChange: (k: string) => void }) {
  const all: RecordWord[] = [{ key: "all", label: "All" }, ...words];
  return (
    <div role="group" aria-label="Filter" className="flex flex-wrap items-center gap-x-4">
      {all.map((w) => (
        <button
          key={w.key}
          type="button"
          aria-pressed={value === w.key}
          onClick={() => onChange(w.key)}
          className={cn("inline-flex min-h-9 items-center gap-1.5 text-ui-text hover:text-ink", value === w.key ? "font-semibold text-ink" : "text-muted")}
        >
          {w.label}
          <span className="t-mono text-muted">{counts[w.key] ?? 0}</span>
        </button>
      ))}
    </div>
  );
}

/** A row's data for `LineRowList`: strings folded into the subtitle, status / amount / value / trailing as cells. */
function toLineRow(r: RecordRow, selectable: boolean): LineRowData {
  const subtitle = (r.meta ?? []).filter((m) => m !== null && m !== undefined && m !== false && m !== "").join(" · ");
  return {
    id: r.id,
    kind: "gear",
    title: r.title,
    subtitle: subtitle || undefined,
    facts: r.amount !== undefined ? { amount: { kind: "money", amount: r.amount } } : {},
    status: r.status,
    menu: r.menu,
    href: r.href,
    selectable: selectable && r.selectable !== false,
    cells: {
      ...(r.value !== undefined ? { value: <span className="font-mono tabular-nums text-ink-2">{r.value}</span> } : {}),
      ...(r.trailing ? { trail: r.trailing } : {}),
    },
  };
}

export function RecordRows(props: RecordRowsProps) {
  const { rows, empty, noun, words = [], bulk, pageSize = DEFAULT_PAGE } = props;
  const [word, setWord] = React.useState("all");
  const [limit, setLimit] = React.useState(pageSize);
  const filtered = React.useMemo(() => (word === "all" ? rows : rows.filter((r) => r.words?.includes(word))), [rows, word]);
  const shown = filtered.slice(0, limit);
  const lineRows = React.useMemo(() => shown.map((r) => toLineRow(r, !!bulk)), [shown, bulk]);
  const ids = React.useMemo(() => visibleRowIds([{ section: { id: "rows", title: "" }, rows: lineRows }]), [lineRows]);
  const selection = useRowSelection(ids);
  const clearSelection = selection.clear;
  React.useEffect(() => {
    clearSelection();
  }, [word, clearSelection]);
  useRecordBulkSignal(!!bulk && selection.count > 0);

  const hasStatus = rows.some((r) => r.status);
  const hasAmount = rows.some((r) => r.amount !== undefined);
  const hasTrail = rows.some((r) => r.trailing && !r.menu);
  const columns: FactColumn[] = [
    ...(hasStatus ? [{ id: "status", header: "Status" }] : []),
    ...(props.valueHeader ? [{ id: "value", header: props.valueHeader, align: "end" as const }] : []),
    ...(hasAmount ? [{ id: "amount", header: props.amountHeader ?? "Amount", align: "end" as const }] : []),
    ...(hasTrail ? [{ id: "trail", header: "" }] : []),
  ];

  if (rows.length === 0) {
    return (
      <div>
        {props.action ? (
          <div className="flex justify-end">
            <Button variant="line" size="sm" onClick={props.action.onSelect}>
              {props.action.label}
            </Button>
          </div>
        ) : null}
        <p className="py-6 text-table-cell text-muted">{empty}</p>
      </div>
    );
  }

  const counts: Record<string, number> = { all: rows.length };
  for (const w of words) counts[w.key] = rows.filter((r) => r.words?.includes(w.key)).length;
  const left = filtered.length - shown.length;
  const footer = typeof props.footer === "function" ? props.footer(filtered) : props.footer;
  const selected = ids.filter((id) => selection.selected.has(id));

  return (
    <div>
      {words.length > 0 || props.action || props.tools ? (
        <div className="mb-1 flex items-center justify-between gap-3">
          {words.length > 0 ? <Words words={words} counts={counts} value={word} onChange={(k) => { setWord(k); setLimit(pageSize); }} /> : <span />}
          <div className="flex items-center gap-3">
            {props.tools}
            {props.action ? (
              <Button variant="line" size="sm" onClick={props.action.onSelect}>
                {props.action.label}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {filtered.length === 0 ? (
        <p className="py-6 text-table-cell text-muted">Nothing matches this word.</p>
      ) : (
        <LineRowList rows={lineRows} columns={columns} selection={bulk ? selection : undefined} itemHeader={props.itemHeader ?? noun.charAt(0).toUpperCase() + noun.slice(1)} />
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-caption text-muted">
        <span>{footer ?? `${filtered.length} ${pluralNoun(noun, filtered.length)}`}</span>
        {left > 0 ? (
          <Button variant="line" size="sm" onClick={() => setLimit((l) => l + pageSize)}>
            Show {Math.min(pageSize, left)} more · {left} left
          </Button>
        ) : null}
      </div>
      {bulk && selection.count > 0 ? <BulkBar selection={selection} actions={bulk(selected)} noun={props.bulkNoun ?? noun} /> : null}
    </div>
  );
}
