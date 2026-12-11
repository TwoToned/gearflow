"use client";
// use-client: interactive — expand state (R-8.1.1)

import * as React from "react";
import { ChevronRight } from "lucide-react";

import { READINESS_VISIBLE_ROWS, type ReadinessVerdict } from "@/lib/job-readiness-verdict";
import type { ReadinessCheck, ReadinessFix } from "@/lib/project-readiness-checks";
import { cn, focusRing } from "@/lib/utils";

/**
 * `Before the gear leaves` (approved direction A): the readiness checklist as ONE card under the Now card. Its
 * head says how many things are left to sort (red when one holds prep, amber otherwise, green when all clear) and,
 * on desktop, `6 of 7 ready`; then every failing check as a row with its own fix (three shown, `and n more ›`
 * expands); then the clear checks folded under `6 checks clear ▸`. From Out onward only what still matters once
 * the gear has left (incidents, blocking discussions, gear still out) lists, under `Still open`, and the card is
 * absent when nothing does.
 *
 * Every row links to the surface that OWNS its fix (`ReadinessFix`); this card never fixes anything itself.
 * `unknown` sits with the things to sort and never counts as ready.
 */

const DOT: Record<ReadinessCheck["severity"], string> = {
  blocking: "bg-action-red",
  warning: "bg-warn",
  unknown: "border-[1.5px] border-dashed border-muted",
  pass: "bg-ok",
};

/**
 * One failing check: dot, finding, and its fix as a link on the right (the whole row is the button, so a phone
 * taps anywhere on it). `inset` pads it for a card edge; the job rail's drawer renders it bare.
 */
export function ReadinessRow({ check, onFix, inset = false }: { check: ReadinessCheck; onFix: (fix: ReadinessFix) => void; inset?: boolean }) {
  const fix = check.fix;
  return (
    <li className="border-t border-line">
      <button
        type="button"
        disabled={!fix}
        onClick={() => fix && onFix(fix)}
        className={cn(
          "flex min-h-11 w-full items-center gap-3 text-left text-ink",
          inset ? "px-4 py-3.5 text-ui-text md:px-5 md:text-card-title" : "py-2 text-table-cell md:min-h-9",
          focusRing,
        )}
      >
        <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", inset && "size-2.5", DOT[check.severity])} />
        <span className="min-w-0 flex-1">
          {check.title}
          {check.detail ? <span className="text-muted"> · {check.detail}</span> : null}
        </span>
        {check.actionLabel ? (
          <span className={cn("inline-flex shrink-0 items-center gap-0.5", inset ? "text-muted md:text-ui-text md:text-link" : "text-caption text-muted")}>
            <span className={cn(inset && "max-md:sr-only")}>{check.actionLabel}</span>
            <ChevronRight className={inset ? "size-3.5" : "size-3"} aria-hidden="true" />
          </span>
        ) : null}
      </button>
    </li>
  );
}

function FailingRows({ rows, onFix }: { rows: ReadinessCheck[]; onFix: (fix: ReadinessFix) => void }) {
  const [expanded, setExpanded] = React.useState(false);
  if (rows.length === 0) return null;
  const shown = expanded ? rows : rows.slice(0, READINESS_VISIBLE_ROWS);
  const more = rows.length - shown.length;
  return (
    <ul aria-label="Things to sort">
      {shown.map((c) => (
        <ReadinessRow key={c.id} check={c} onFix={onFix} inset />
      ))}
      {more > 0 || (expanded && rows.length > READINESS_VISIBLE_ROWS) ? (
        <li className="border-t border-line">
          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            className={cn("flex min-h-11 w-full items-center px-4 text-left text-ui-text text-muted hover:text-ink md:px-5", focusRing)}
          >
            {more > 0 ? `and ${more} more ›` : "show fewer"}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/** `6 checks clear ▸`: what passed, folded (detail is folded, not deleted). */
function ClearChecks({ clear }: { clear: ReadinessCheck[] }) {
  if (clear.length === 0) return null;
  return (
    <details className="group border-t border-line">
      <summary className={cn("flex min-h-11 cursor-pointer list-none items-center px-4 text-ui-text text-muted hover:text-ink md:px-5 [&::-webkit-details-marker]:hidden", focusRing)}>
        {clear.length} {clear.length === 1 ? "check" : "checks"} clear{" "}
        <span aria-hidden="true" className="ml-1 inline-block transition-transform group-open:rotate-90">▸</span>
      </summary>
      <ul aria-label="Checks clear" className="px-4 pb-3 md:px-5">
        {clear.map((c) => (
          <li key={c.id} className="flex items-center gap-3 py-1 text-ui-text text-muted">
            <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", DOT.pass)} />
            {c.title}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The head's count word: red when a blocker holds prep, amber while anything is left, green when all clear. */
function countWord(verdict: ReadinessVerdict): { text: string; tone: string } {
  const n = verdict.failing.length;
  if (n === 0) return { text: "all clear", tone: "text-ok" };
  return { text: `${n} to sort`, tone: verdict.tone === "held" ? "text-t-out" : "text-warn" };
}

/** `Before the gear leaves · 1 to sort` and, on desktop, `6 of 7 ready`; `Still open · n to sort` from Out onward. */
function ReadinessHead({ verdict }: { verdict: ReadinessVerdict | null }) {
  const title = verdict?.mode === "state" ? "Still open" : "Before the gear leaves";
  const word = verdict ? countWord(verdict) : null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3.5 md:px-5 md:py-4">
      <h2 className="text-card-title font-bold text-ink md:text-section-header">
        {title}
        {word ? (
          <>
            {" · "}
            <span className={word.tone}>{word.text}</span>
          </>
        ) : null}
      </h2>
      {verdict?.mode === "checklist" ? (
        <span className="font-mono text-ui-text tabular-nums text-muted max-md:hidden">
          {verdict.clear.length} of {verdict.total} ready
        </span>
      ) : null}
    </div>
  );
}

export function ReadinessSection({ verdict, onFix }: { verdict: ReadinessVerdict | null; onFix: (fix: ReadinessFix) => void }) {
  if (verdict && verdict.mode === "state" && verdict.failing.length === 0) return null;
  return (
    <section aria-label="Readiness" className="overflow-hidden rounded-[var(--r)] border border-line bg-paper-2">
      <ReadinessHead verdict={verdict} />
      {verdict ? (
        <>
          <FailingRows rows={verdict.failing} onFix={onFix} />
          <ClearChecks clear={verdict.clear} />
        </>
      ) : (
        <p className="border-t border-line px-4 py-3.5 text-ui-text text-muted md:px-5">Checking readiness…</p>
      )}
    </section>
  );
}
