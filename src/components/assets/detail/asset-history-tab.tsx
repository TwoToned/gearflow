"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";

import { StatusWord } from "@/components/ui/status-word";
import { useFormatters } from "@/components/providers/format-provider";
import { useEntityActivityLog } from "@/hooks/use-activity-log";
import { useStableNow } from "@/hooks/use-stable-now";
import { dayHeading, historyStream, type HistoryChange, type HistoryEvent, type HistoryJob, type HistoryWord } from "@/lib/asset-record";
import type { NativeAssetDetail } from "@/lib/asset-detail-reconstruct";
import { plural } from "@/lib/list-write-toast";
import { getStatusIntent } from "@/lib/status-colors";
import { formatLabel, lineItemStatusLabels } from "@/lib/status-labels";
import { FilterWords } from "./filter-words";

const PAGE = 8;
const WORDS = [["all", "All"], ["jobs", "Jobs"], ["changes", "Changes"]] as const;

/** The unit's jobs as stream events (`Out 7 Nov · returned 9 Nov`). */
function jobEvents(asset: NativeAssetDetail, formatDate: (d: Date) => string): HistoryJob[] {
  return asset.lineItems.map((li) => ({
    id: li.id,
    at: li.checkedOutAt ? new Date(li.checkedOutAt).getTime() : 0,
    projectId: li.projectId,
    projectNumber: li.project.projectNumber,
    projectName: li.project.name,
    status: li.status,
    span: `${li.checkedOutAt ? `Out ${formatDate(new Date(li.checkedOutAt))}` : "Assigned"}${li.returnedAt ? ` · returned ${formatDate(new Date(li.returnedAt))}` : li.checkedOutAt ? " · still out" : ""}`,
  }));
}

/** Consecutive events under one day heading (the stream is already newest first). */
function groupByDay(events: HistoryEvent[], now: number, format: (d: Date) => string): { day: string; events: HistoryEvent[] }[] {
  const groups: { day: string; events: HistoryEvent[] }[] = [];
  for (const e of events) {
    const day = e.at ? dayHeading(e.at, now, format) : "Earlier";
    const tail = groups[groups.length - 1];
    if (tail?.day === day) tail.events.push(e);
    else groups.push({ day, events: [e] });
  }
  return groups;
}

function Event({ e, time }: { e: HistoryEvent; time: (at: number) => string }) {
  if (e.type === "job") {
    return (
      <li className="flex min-h-12 items-center gap-3 border-t border-line py-1.5 text-table-cell">
        <span className="t-mono min-w-14 shrink-0 whitespace-nowrap text-muted">{e.projectNumber}</span>
        <span className="min-w-0 flex-1">
          <Link href={`/projects/${e.projectId}`} className="block truncate font-medium text-ink hover:text-link hover:underline">{e.projectName}</Link>
          <span className="block truncate text-caption text-muted">{e.span}</span>
        </span>
        <StatusWord status={{ label: lineItemStatusLabels[e.status] ?? formatLabel(e.status), intent: getStatusIntent("lineItem", e.status) }} />
      </li>
    );
  }
  return (
    <li className="flex min-h-11 items-baseline gap-3 border-t border-line py-1.5 text-table-cell">
      <span className="t-mono w-14 shrink-0 text-muted">{time(e.at)}</span>
      <span className="min-w-0 flex-1 text-ink-2">{e.who ? <b className="font-medium text-ink">{e.who}</b> : null}{e.who ? " " : ""}{e.text}</span>
    </li>
  );
}

/**
 * History (§9d): ONE merged, newest-first stream under day headings: jobs (`Out … · returned …`, dot-word
 * state) interleaved with changes (time, who, what). Words `All Jobs Changes`, `Show 8 more · n left`, and
 * the footer `n events · the audit trail, newest first`.
 */
export function AssetHistoryTab({ asset }: { asset: NativeAssetDetail }) {
  const now = useStableNow();
  const { formatDate, formatDateWithTime } = useFormatters();
  const [word, setWord] = useState<HistoryWord>("all");
  const [shown, setShown] = useState(PAGE);
  const { data } = useEntityActivityLog("asset", asset.id, 200);
  const changes: HistoryChange[] = useMemo(
    () => ((data?.items ?? []) as Record<string, unknown>[]).map((l) => ({ id: l.id as string, at: new Date(l.createdAt as string).getTime(), who: (l.userName as string) || null, text: String(l.summary ?? "") })),
    [data],
  );
  const stream = useMemo(() => historyStream(jobEvents(asset, (d) => formatDate(d)), changes, word), [asset, changes, word, formatDate]);
  const page = stream.slice(0, shown);
  const time = (at: number) => formatDateWithTime(new Date(at)).split(/\s+/).pop() ?? "";
  return (
    <div className="space-y-3">
      <FilterWords value={word} onChange={(w) => { setWord(w); setShown(PAGE); }} items={WORDS} />
      {stream.length === 0 ? <p className="py-8 text-center text-table-cell text-muted">No history yet. It shows up here once this unit is on a job or changes.</p> : (
        <ul>
          {groupByDay(page, now, (d) => formatDate(d)).map((g) => (
            <Fragment key={g.day}>
              <li className="pb-1 pt-3 text-badge font-semibold uppercase tracking-wide text-muted">{g.day}</li>
              {g.events.map((e) => <Event key={e.id} e={e} time={time} />)}
            </Fragment>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-3 border-t border-line pt-2 text-caption text-muted">
        <span>{plural(stream.length, "event")} · the audit trail, newest first</span>
        {stream.length > shown ? <button type="button" className="ml-auto min-h-11 text-link hover:underline md:min-h-0" onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, stream.length - shown)} more · {stream.length - shown} left</button> : null}
      </div>
      {asset.facts.jobsTruncated ? <p className="text-caption text-muted">Showing the newest {asset.lineItems.length} jobs.</p> : null}
    </div>
  );
}
