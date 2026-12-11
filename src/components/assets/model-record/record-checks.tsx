"use client";

import { ChecksCard, type CheckRowData } from "@/components/ui/record-cards/checks";

/** One health check on a record's Overview (kit, location). `action` is present only when the fix can run here. */
export interface RecordCheckRow {
  key: string;
  tone: "error" | "warn" | "unknown" | "pass";
  title: string;
  detail?: string;
  action?: { label: string; onSelect: () => void } | null;
}

const SEVERITY = { error: "blocking", warn: "warning", unknown: "unknown", pass: "pass" } as const;

/**
 * The kit and location checks on the record-card kit's `ChecksCard`: the verdict (`Can't go out`, `Nearly tidy`) is
 * the title, red when it blocks; `n of m checks clear` is the quiet tally; failing rows link to their fix and the
 * clear ones fold. The rows and the verdict are the record's own derivation (`kitHealth`, `locationHealth`).
 */
export function RecordChecksCard({ head, lead, blocked, rows }: { head: string; lead: string; blocked: boolean; rows: RecordCheckRow[] }) {
  const data: CheckRowData[] = rows.map((r) => ({
    id: r.key,
    severity: SEVERITY[r.tone],
    title: r.title,
    detail: r.detail,
    actionLabel: r.action?.label,
    onAction: r.action?.onSelect,
  }));
  return (
    <ChecksCard
      label="Health"
      title={<span className={blocked ? "text-t-out" : head === "Ready to go" || head === "All tidy" ? "text-ok" : "text-ink"}>{head}</span>}
      summary={lead}
      rows={data}
    />
  );
}
