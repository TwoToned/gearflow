"use client";

import { useState } from "react";
import Link from "next/link";
import { Camera } from "lucide-react";

import { FilterWords, linkWord } from "@/components/assets/detail/filter-words";
import { scanHref } from "@/lib/scan-page";
import { useCanDo } from "@/lib/use-permissions";
import { useFormatters } from "@/components/providers/format-provider";
import { StatusWord } from "@/components/ui/status-word";
import { useServerQuery } from "@/hooks/use-server-query";
import { useActiveOrganization } from "@/lib/auth-client";
import { plural } from "@/lib/list-write-toast";
import type { StatusValue } from "@/lib/primitives/types";
import { getCheckHistory } from "@/server/check-records";

type ContextFilter = "ALL" | "PREP" | "RETURN" | "AD_HOC";

const WORDS: readonly (readonly [ContextFilter, string])[] = [["ALL", "All"], ["PREP", "Prep"], ["RETURN", "Return"], ["AD_HOC", "Ad hoc"]];
const CONTEXT_LABELS: Record<string, string> = { PREP: "Prep", RETURN: "Return", AD_HOC: "Ad hoc" };

/** Pass / Fail / Notes as the dot-word the rest of the app uses. */
const RESULT: Record<string, StatusValue> = {
  PASS: { label: "Pass", intent: "success" },
  FAIL: { label: "Fail", intent: "error" },
  NOTES_ONLY: { label: "Notes", intent: "info" },
};

/** The unit's check records (one-shot), shared by the tab and its count. */
export function useAssetCheckRecords(assetId: string, filter: ContextFilter = "ALL") {
  const { data: org } = useActiveOrganization();
  return useServerQuery({
    queryKey: ["asset-check-history", org?.id, assetId, filter],
    queryFn: () => getCheckHistory(assetId, filter === "ALL" ? undefined : filter),
  });
}

/**
 * Checks (§9d): `All Prep Return Ad hoc` as underlined words, sessions as dated group headings
 * (`Prep · #2341 Hilton · Sam Okafor · Fri 7 Nov 16:40`), result rows with a dot-word Pass / Fail / Notes
 * and a photo count, and the footer `n results · n sessions`.
 */
export function AssetChecksTab({ assetId, assetTag }: { assetId: string; assetTag?: string }) {
  const mayScan = useCanDo("warehouse", "scan");
  const [filter, setFilter] = useState<ContextFilter>("ALL");
  const { formatDateWithTime } = useFormatters();
  const { data = [], isLoading } = useAssetCheckRecords(assetId, filter);
  if (isLoading) return <p className="py-6 text-table-cell text-muted">Loading checks…</p>;
  const sessions = groupBySession(data as unknown as Record<string, unknown>[]);
  const results = sessions.reduce((n, s) => n + s.records.length, 0);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <FilterWords value={filter} onChange={setFilter} items={WORDS} />
        <span className="flex-1" />
        {/* The Scan page's check form for this tag: an ad hoc check is a check outside a job (no new write). */}
        {assetTag && mayScan ? <Link href={scanHref({ mode: "check", tag: assetTag })} className={linkWord}>Run an ad hoc check ›</Link> : null}
      </div>
      {sessions.length === 0 ? (
        <div className="py-10 text-center">
          <p className="text-ui-text text-ink-2">No check records yet</p>
          <p className="mt-1 text-caption text-muted">Check results will appear here after warehouse prep or return.</p>
        </div>
      ) : sessions.map((s) => (
        <section key={s.key} aria-label={`${CONTEXT_LABELS[s.context] ?? s.context} check`}>
          <h3 className="flex flex-wrap items-baseline gap-x-2 border-b border-line pb-1 text-table-cell font-semibold text-ink">
            <span>{CONTEXT_LABELS[s.context] ?? s.context}</span>
            {s.project ? <Link href={`/warehouse/${s.project.id}`} className="font-medium text-link hover:underline"><span className="t-mono">{s.project.projectNumber}</span> {s.project.name}</Link> : null}
            {s.performedBy ? <span className="font-normal text-muted">· {s.performedBy}</span> : null}
            <span className="font-normal text-muted">· {formatDateWithTime(s.performedAt)}</span>
          </h3>
          <ul>
            {s.records.map((r) => (
              <li key={r.id} className="flex min-h-11 items-center gap-3 border-b border-line py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="text-table-cell font-medium text-ink">{r.label}</span>
                  {r.value ? <span className="ml-2 text-caption text-muted">{r.value}</span> : null}
                  {r.notes ? <span className="block truncate text-caption text-muted">{r.notes}</span> : null}
                </span>
                {r.photos.length > 0 ? <span className="flex items-center gap-1 text-caption text-muted"><Camera className="size-3" aria-hidden="true" />{r.photos.length}</span> : null}
                <StatusWord status={RESULT[r.result] ?? RESULT.NOTES_ONLY} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className="flex items-center gap-3 border-t border-line pt-2 text-caption text-muted">
        <span>{plural(results, "result")} · {plural(sessions.length, "session")}</span>
      </div>
    </div>
  );
}

// ─── Group records by session ────────────────────────────────────────────

interface SessionRecord { id: string; result: string; label: string; value: string | null; notes: string | null; photos: string[] }
interface Session {
  key: string;
  context: string;
  performedAt: string;
  performedBy: string | null;
  project: { id: string; projectNumber: string; name: string } | null;
  records: SessionRecord[];
}

/** One session = the same context, performer and minute. */
function groupBySession(items: Record<string, unknown>[]): Session[] {
  const sessions = new Map<string, Session>();
  for (const item of items) {
    const performedAt = item.performedAt as string;
    const context = item.context as string;
    const by = item.performedBy as { name?: string } | null;
    const lineItem = item.lineItem as { project?: Session["project"] } | null;
    const key = `${context}-${new Date(performedAt).toISOString().slice(0, 16)}-${by?.name || "unknown"}`;
    if (!sessions.has(key)) sessions.set(key, { key, context, performedAt, performedBy: by?.name ?? null, project: lineItem?.project ?? null, records: [] });
    sessions.get(key)!.records.push({
      id: item.id as string,
      result: item.result as string,
      label: (item.checkItem as { label: string }).label,
      value: item.value as string | null,
      notes: item.notes as string | null,
      photos: (item.photos as string[]) || [],
    });
  }
  return Array.from(sessions.values());
}
