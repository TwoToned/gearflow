"use client";

import { ChecksCard, CheckRow, type CheckRowData } from "@/components/ui/record-cards/checks";
import type { ReadinessVerdict } from "@/lib/job-readiness-verdict";
import type { ReadinessCheck, ReadinessFix } from "@/lib/project-readiness-checks";

/**
 * `Before the gear leaves` (approved direction A), on the record-card kit's `ChecksCard`: the readiness checklist
 * as ONE card under the Now card. Its head says how many things are left to sort (red when one holds prep, amber
 * otherwise, green when all clear) and, on desktop, `6 of 7 ready`; then every failing check as a row with its own
 * fix (three shown, `and n more ›` expands); then the clear checks folded under `6 checks clear ▸`. From Out onward
 * only what still matters once the gear has left (incidents, blocking discussions, gear still out) lists, under
 * `Still open`, and the card is absent when nothing does.
 *
 * Every row links to the surface that OWNS its fix (`ReadinessFix`); this card never fixes anything itself.
 * `unknown` sits with the things to sort and never counts as ready.
 */

function rowOf(check: ReadinessCheck, onFix: (fix: ReadinessFix) => void): CheckRowData {
  const fix = check.fix;
  return {
    id: check.id,
    severity: check.severity,
    title: check.title,
    detail: check.detail,
    actionLabel: check.actionLabel,
    onAction: fix ? () => onFix(fix) : undefined,
  };
}

/** One failing check, bare (the job rail's drawer lists them outside a card). */
export function ReadinessRow({ check, onFix }: { check: ReadinessCheck; onFix: (fix: ReadinessFix) => void }) {
  return <CheckRow row={rowOf(check, onFix)} bare />;
}

/** The head's count word: red when a blocker holds prep, amber while anything is left, green when all clear. */
function countWord(verdict: ReadinessVerdict): { text: string; tone: string } {
  const n = verdict.failing.length;
  if (n === 0) return { text: "all clear", tone: "text-ok" };
  return { text: `${n} to sort`, tone: verdict.tone === "held" ? "text-t-out" : "text-warn" };
}

export function ReadinessSection({ verdict, onFix }: { verdict: ReadinessVerdict | null; onFix: (fix: ReadinessFix) => void }) {
  if (verdict && verdict.mode === "state" && verdict.failing.length === 0) return null;
  const rows = verdict ? [...verdict.failing, ...verdict.clear].map((c) => rowOf(c, onFix)) : null;
  return (
    <ChecksCard
      label="Readiness"
      title={verdict?.mode === "state" ? "Still open" : "Before the gear leaves"}
      word={verdict ? countWord(verdict) : null}
      summary={verdict?.mode === "checklist" ? `${verdict.clear.length} of ${verdict.total} ready` : null}
      rows={rows}
      loading="Checking readiness…"
    />
  );
}
