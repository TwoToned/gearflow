"use client";

import type { ReactNode } from "react";
import { ScanStrip, type ScanStripEntry } from "@/components/ui/scan-strip";

/**
 * The live panel a continuous camera shows under its viewport for a surface whose results are its own scan strip
 * (the floor's Look up and Receive, Put away, a location count): the same entries, newest first, plus an optional
 * summary line on top. Presentational: the surface's scan path decides every entry.
 */
export function LiveScanList({ entries, summary, hint = "Scanned tags show here. The camera keeps scanning." }: {
  entries: ScanStripEntry[];
  summary?: ReactNode;
  hint?: string;
}) {
  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      {summary ? <p className="text-caption text-ink-2" aria-live="polite">{summary}</p> : null}
      {entries.length > 0 ? <ScanStrip entries={entries} /> : <p className="text-[14px] text-muted">{hint}</p>}
    </div>
  );
}
