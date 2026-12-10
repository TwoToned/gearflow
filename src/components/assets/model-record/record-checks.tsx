"use client";

import { useState } from "react";

import { linkBtn } from "./model-facts";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** One health check on a record's Overview (kit, location). `action` is present only when the fix can run here. */
export interface RecordCheckRow {
  key: string;
  tone: "error" | "warn" | "unknown" | "pass";
  title: string;
  detail?: string;
  action?: { label: string; onSelect: () => void } | null;
}

/**
 * The checks under a record's verdict (`Ready to go` · `2 of 4 checks clear`): the failing ones first as rows (four,
 * then `and n more ›`), each with its one fix, then the clear ones as one muted line of names. The lead above already
 * counts them, so the clear line never repeats the count (it once read `2 of 2 checks clear` over `2 checks · …`), the
 * same as `ChecklistSection`. One component for every record that has these checks.
 */
export function RecordChecks({ rows }: { rows: RecordCheckRow[] }) {
  const [all, setAll] = useState(false);
  const todo = rows.filter((r) => r.tone !== "pass");
  const clear = rows.filter((r) => r.tone === "pass");
  const shown = all ? todo : todo.slice(0, 4);
  return (
    <>
      {shown.length > 0 ? (
        <ul className="mt-3 divide-y divide-line border-y border-line">
          {shown.map((r) => (
            <li key={r.key} className="flex min-h-11 items-center gap-3 py-1.5">
              <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", r.tone === "error" ? "bg-t-out" : r.tone === "unknown" ? "bg-muted" : "bg-warn")} />
              <span className="min-w-0 flex-1 text-table-cell text-ink">{r.title}{r.detail ? <span className="text-muted"> · {r.detail}</span> : null}</span>
              {r.action ? (
                <Button variant="ghost" size="sm" className="text-muted" onClick={r.action.onSelect}>{r.action.label} ›</Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {todo.length > 4 ? <button type="button" className={cn(linkBtn, "mt-2 text-muted")} onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `and ${todo.length - 4} more`} ›</button> : null}
      {clear.length > 0 ? <p className="mt-2 text-caption text-muted">{clear.map((c) => c.title).join(" · ")}</p> : null}
    </>
  );
}
