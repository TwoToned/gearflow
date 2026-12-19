"use client";
// use-client: renders the device's offline copy, read in the browser (R-8.1.1)

import { formatDateDayMonth } from "@/lib/formatters";
import type { OfflineJobSummary } from "@/lib/offline/jobs";

function dates(j: OfflineJobSummary): string {
  if (!j.start && !j.end) return "";
  const a = formatDateDayMonth(j.start);
  const b = formatDateDayMonth(j.end);
  return a === b || !b ? a : `${a} – ${b}`;
}

/** The warehouse jobs this device kept, nearest start first; a tap opens one. */
export function OfflineJobList({ jobs, onOpen }: { jobs: OfflineJobSummary[]; onOpen: (id: string) => void }) {
  if (jobs.length === 0) {
    return <p className="t-reading-body text-muted">No warehouse jobs from the last week or the next month were kept on this device.</p>;
  }
  return (
    <ul className="divide-y divide-line rounded-[var(--radius)] border border-line">
      {jobs.map((j) => (
        <li key={j.id}>
          <button type="button" onClick={() => onOpen(j.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-card">
            <span className="min-w-0">
              <span className="block truncate font-semibold text-ink">#{j.projectNumber} {j.name}</span>
              <span className="block truncate text-[13px] text-muted">{[j.clientName, dates(j)].filter(Boolean).join(" · ")}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
