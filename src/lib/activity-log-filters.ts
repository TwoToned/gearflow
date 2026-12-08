/**
 * Shared activity-log filter shape + date coercion. Plain module (not "use server")
 * so both the browser-direct read hook (`use-activity-log.ts`) and the server-only CSV
 * export (`src/server/activity-log.ts`) can import it.
 */

export interface ActivityLogFilters {
  page?: number;
  pageSize?: number;
  entityType?: string;
  action?: string;
  userId?: string;
  entityId?: string;
  projectId?: string;
  assetId?: string;
  search?: string;
  startDate?: string | Date;
  endDate?: string | Date;
  sort?: string;
  order?: "asc" | "desc";
  /** Phase 4 (#1000): `true` shows only API-key-authored rows, `false` only
   *  human-authored, omitted shows both. See `convex/activityLog.ts` `isAgentAuthored`. */
  agentAuthored?: boolean;
}

/** Filter date → epoch ms. */
export function startMs(d?: string | Date): number | undefined {
  return d != null ? new Date(d).getTime() : undefined;
}

/** endDate is pushed to end-of-day (Prisma parity). */
export function endMs(d?: string | Date): number | undefined {
  if (d == null) return undefined;
  const end = new Date(d);
  end.setHours(23, 59, 59, 999);
  return end.getTime();
}

/**
 * The Activity log's header line. The read scans a bounded window (`activityLog.list`'s
 * `SCAN_CAP`) and says so with `capped`; a capped count is never printed as a confident
 * total: `The newest 10,000 events across your workspace`, or `at least n` once filtered.
 */
export function activityLogDescription(
  { total, capped, scopeLabel, filtered }: { total: number; capped: boolean; scopeLabel: string | null; filtered: boolean },
  formatNumber: (n: number) => string,
): string {
  const events = `${formatNumber(total)} ${total === 1 ? "event" : "events"}`;
  const narrowed = capped && (filtered || !!scopeLabel) ? `at least ${events}` : events;
  if (scopeLabel) return `Filtered to ${scopeLabel} · ${narrowed}`;
  if (filtered) return filteredLine(total, narrowed);
  return wholeLogLine(total, capped, events);
}

function filteredLine(total: number, count: string): string {
  if (total === 0) return "No events match";
  return `${count} ${total === 1 ? "matches" : "match"}`;
}

function wholeLogLine(total: number, capped: boolean, events: string): string {
  if (total === 0) return "Audit trail of every action taken by your team.";
  return capped ? `The newest ${events} across your workspace` : `${events} recorded across your workspace`;
}

/**
 * `Job 261201 The Romeos Band` when the log is scoped to one record: the record's own name from its rows (every audit
 * row carries `entityName`), else `this job`. Never a raw id (`Job d9psipu4…`).
 */
export function activityScopeLabel(typeLabel: string, rows: readonly { entityId?: string; entityName?: string | null }[], entityId: string): string {
  const name = rows.find((r) => r.entityId === entityId && r.entityName)?.entityName;
  return name ? `${typeLabel} ${name}` : `this ${typeLabel.toLowerCase()}`;
}
