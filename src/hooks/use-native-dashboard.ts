"use client";

import { useEffect, useState } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { api } from "../../convex/_generated/api";

const MINUTE = 60_000;
// Counters are maintained per-write in-transaction (convex/lib/counters.ts), so the
// on-view reconcile is now only a DRIFT BACKSTOP — throttle it to a long window
// (≤ once/hour/org) instead of the old per-minute refresh, so the whole-org
// `.collect()` recompute stays off the hot path.
const RECONCILE_BACKSTOP_MS = 60 * MINUTE;

export interface NativeDashboardStats {
  /** Asset UNITS (bulk quantity included). */
  totalAssets: number;
  /** Asset ROWS, the Assets page's figure: active serialised assets + active bulk rows. */
  assetRows: number;
  /** The bulk-row read was capped: print `n+`. */
  assetRowsTruncated?: boolean;
  checkedOutAssets: number;
  activeProjects: number;
  activeCrew: number;
  pendingCrewOffers: number;
  /** The Maintenance page's Overdue tile (every record, schedule cycles included). */
  maintenanceDue: number;
  /** A maintenance read cap was hit: print `n+`. */
  maintenanceTruncated?: boolean;
  /** WS6 #945 — distinct models with an overdue recurring-PM cycle (those
   *  cycles are also in `maintenanceDue`). */
  modelsDueForService: number;
  /** CHECKED_OUT lines on overdue-return jobs: the tile's sub-line (D85). */
  overdueReturns: number;
  /** Overdue-return JOBS (`convex/lib/overdueReturns.ts`): the tile's number, what `?overdue=1` lists. */
  overdueReturnJobs: number;
  /** Of those, jobs whose status says they are finished (Completed, Invoiced, Returned, Cancelled). */
  overdueClosedJobs: number;
  /** A read cap was hit: print `n+`. */
  overdueTruncated: boolean;
  countersReady: boolean;
}

/**
 * Native getDashboardStats: the seven dashboard stats from `dashboardStats.bundle`
 * — the six counters read O(1) from `dashboardCounters` + the two date-derived
 * metrics computed at read. Reactive over the WebSocket (re-runs when counters or
 * the date-derived source rows change, and each minute as `now` rolls over).
 *
 * Counters are maintained per-write in-transaction (convex/lib/counters.ts); this
 * hook also fires a THROTTLED `reconcileIfStale` once on mount as a DRIFT BACKSTOP
 * (≤ once/hour/org) so any residual drift self-heals and a brand-new org gets its
 * row — a fresh row is a cheap no-op. Skips unless the flag is on and orgId is known.
 */
export function useNativeDashboardStats(
  orgId: string | undefined,
): { data: NativeDashboardStats | undefined; isLoading: boolean } {
  const enabled = !!orgId;
  // Minute-bucketed so the subscription arg is stable within a minute (it refreshes
  // the date-derived metrics each minute) — queries can't read the clock themselves.
  const nowBucket = enabled ? Math.floor(Date.now() / MINUTE) * MINUTE : 0;

  const raw = useAuthedQuery(
    api.dashboardStats.bundle,
    enabled ? { orgId: orgId!, now: nowBucket } : "skip",
  ) as NativeDashboardStats | undefined;
  // `countersReady === false` means the sharded counters aren't seeded yet (a brand-new
  // org, or the one-time gate-#3 migration window on a legacy row) — the counts would be
  // wrong-zeros. Treat that as still-loading (StatTiles show skeletons) rather than
  // surfacing zeros; the reconcileIfStale effect below seeds them and the reactive query
  // re-runs with real values. A reconciled empty org has countersReady=true (legit zeros).
  const data = raw?.countersReady === false ? undefined : raw;

  const { isAuthenticated } = useConvexAuth();
  const reconcileIfStale = useMutation(api.dashboardCounters.reconcileIfStale);
  // Retry counter (a dep of the effect) so a FAILED backstop reconcile can be
  // re-attempted — otherwise a transient failure on an UNSEEDED org would leave the
  // dashboard stuck on skeletons (countersReady never flips). A seeded org resolves
  // on the first success and never re-fires.
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled || !isAuthenticated || !orgId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Best-effort drift backstop: reconcile only if the row is stale by the long
    // backstop window (per-write deltas keep it fresh in between), OR the shards are
    // unseeded (self-heals the gate-#3 migration on first view). ≤ once/hour/org.
    void reconcileIfStale({ orgId, now: Date.now(), maxAgeMs: RECONCILE_BACKSTOP_MS }).catch(() => {
      if (retry < 3) timer = setTimeout(() => setRetry((n) => n + 1), 4000);
    });
    // Clear the pending retry on unmount / dep change (no setState after unmount).
    return () => {
      if (timer) clearTimeout(timer);
    };
    // `retry` is intentionally a dep: bumping it re-runs the backstop after a failure.
  }, [enabled, isAuthenticated, orgId, reconcileIfStale, retry]);

  return { data, isLoading: enabled && data === undefined };
}

/**
 * The remaining bounded dashboard reads, native (Phase 3): upcoming projects, my
 * home, my blocking comments, recent activity. Each is a reactive useQuery over a
 * Convex composite; the consumers parse dates with `new Date()`, so the queries
 * return epoch-ms.
 */
export function useNativeUpcoming(orgId: string | undefined) {
  const enabled = !!orgId;
  const nowBucket = enabled ? Math.floor(Date.now() / MINUTE) * MINUTE : 0;
  return useAuthedQuery(api.dashboardLists.upcoming, enabled ? { orgId: orgId!, now: nowBucket } : "skip");
}

/** How many live jobs On the floor now shows; the header counts the org-wide total. */
const FLOOR_ROWS = 4;

/**
 * On the floor now: the ORG's live jobs (the Jobs `out` segment, soonest due back
 * first), through the existing Jobs list query — the same set the widget's
 * `View all ›` (the org-wide floor) works from. `total` is counted before the page
 * is cut, never after a slice.
 */
export function useNativeFloorJobs(orgId: string | undefined) {
  return useAuthedQuery(
    api.projects.listPage,
    orgId ? { orgId, segment: "out", sortBy: "rentalEndDate", sortOrder: "asc", page: 1, pageSize: FLOOR_ROWS } : "skip",
  );
}

export function useNativeHome(orgId: string | undefined) {
  const enabled = !!orgId;
  return useAuthedQuery(api.dashboardLists.home, enabled ? { orgId: orgId! } : "skip");
}

export function useNativeBlocking(orgId: string | undefined) {
  const enabled = !!orgId;
  const nowBucket = enabled ? Math.floor(Date.now() / MINUTE) * MINUTE : 0;
  return useAuthedQuery(api.dashboardLists.blocking, enabled ? { orgId: orgId!, now: nowBucket } : "skip");
}

/**
 * dashboardLists.pendingCrewOffers: pending crew offers scoped to current/future
 * gigs only — the "needs attention" chip's count. Distinct from
 * `stats.pendingCrewOffers` (the raw org-wide counter, still used elsewhere as a
 * general activity stat): a job that's closed out, cancelled, or already past
 * shouldn't keep nagging the dashboard for an offer nobody will act on.
 */
export function useNativePendingCrewOffers(orgId: string | undefined): number | undefined {
  const enabled = !!orgId;
  const nowBucket = enabled ? Math.floor(Date.now() / MINUTE) * MINUTE : 0;
  return useAuthedQuery(
    api.dashboardLists.pendingCrewOffers,
    enabled ? { orgId: orgId!, now: nowBucket } : "skip",
  ) as number | undefined;
}

export function useNativeActivity(orgId: string | undefined) {
  const enabled = !!orgId;
  return useAuthedQuery(api.dashboardActivity.bundle, enabled ? { orgId: orgId! } : "skip");
}

interface NativeMyOpenTask {
  id: string;
  title: string;
  status: "TODO" | "IN_PROGRESS" | "DONE";
  priority: "LOW" | "NORMAL" | "HIGH";
  dueDate: number | null;
  overdue: boolean;
  // null for a personal task (Phase 1, #1243 quick-add with no project); projectName/
  // projectNumber are "" in that case.
  projectId: string | null;
  projectName: string;
  projectNumber: string;
  assigneeUserId: string | null;
  assigneeCrewId: string | null;
}

/**
 * projectTasks.myOpenTasks: this user's open tasks across every project (direct +
 * crew assignment) plus personal tasks with no project, sorted overdue → due asc →
 * undated last → priority, bounded to 100. Backs `MyTasksWidget` and `/my-tasks`.
 * Minute-bucketed `now`, same convention as the rest of this file (queries
 * can't read the clock).
 */
export function useNativeMyOpenTasks(orgId: string | undefined) {
  const enabled = !!orgId;
  const nowBucket = enabled ? Math.floor(Date.now() / MINUTE) * MINUTE : 0;
  return useAuthedQuery(
    api.projectTasks.myOpenTasks,
    enabled ? { orgId: orgId!, now: nowBucket } : "skip",
  ) as NativeMyOpenTask[] | undefined;
}

export interface NativeOverbookingCounts {
  hardCount: number;
  pencilledCount: number;
  saleStockCount: number;
  firstPencilledJobs?: string[];
}

/**
 * overbookingBoard.counts: the three Overbookings & Gaps dashboard-chip counts
 * (WS3 #942) — hard overbookings, pencilled collisions, sale stock to
 * procure — over the board's default 30-day horizon (the dashboard has no
 * range picker; open `/overbookings` for that). Deliberately the CHEAP counts
 * query, not the full `bundle` subscription the board page uses — a chip
 * needs three numbers, not every row.
 */
const DAY_MS = 24 * 60 * MINUTE;

export function useNativeOverbookingCounts(orgId: string | undefined): NativeOverbookingCounts | undefined {
  const enabled = !!orgId;
  const nowBucket = enabled ? Math.floor(Date.now() / MINUTE) * MINUTE : 0;
  const rangeEnd = enabled ? nowBucket + 30 * DAY_MS : 0;
  return useAuthedQuery(
    api.overbookingBoard.counts,
    enabled ? { orgId: orgId!, rangeStart: nowBucket, rangeEnd } : "skip",
  ) as NativeOverbookingCounts | undefined;
}

export interface NativeOrgFinanceCounts {
  quotesOutCount: number;
  expiringCount: number;
  neverSentCount: number;
  outstandingCount: number;
  /** D88: issued invoices past their due day and not settled. */
  overdueCount: number;
  /** What is still owed on them (derived remaining balance). */
  overdueOutstanding: number;
  /** The ISSUED scan hit its cap: the overdue figures are a lower bound. */
  overdueTruncated: boolean;
}

/**
 * financeOrg.counts: the org-level Finance section's dashboard-chip counts
 * (#992, Phase F) — same bounded reads `financeOrg.bundle` uses, small return
 * shape, mirroring `useNativeOverbookingCounts` above. `null` when the
 * caller's role can't read invoices (the server answers null rather than
 * throwing, so a mismatched role never crashes Home).
 */
export function useNativeOrgFinanceCounts(orgId: string | undefined): NativeOrgFinanceCounts | null | undefined {
  const enabled = !!orgId;
  const nowBucket = enabled ? Math.floor(Date.now() / MINUTE) * MINUTE : 0;
  return useAuthedQuery(
    api.financeOrg.counts,
    enabled ? { orgId: orgId!, now: nowBucket } : "skip",
  ) as NativeOrgFinanceCounts | null | undefined;
}

export interface NativeSubHireStats {
  activeSubHires: number;
  monthlySubHireCost: number;
  overdueReturns: number;
  firstOverdue?: { orderNumber: string; supplierName: string | null } | null;
}

/**
 * Native getSubHireDashboardStats: the org's (bounded) sub-hire heads aggregated
 * reactively — no counter needed. `now` is minute-bucketed and `monthStart` is the
 * first of the current month (both client-computed; queries can't read the clock).
 */
export function useNativeSubHireStats(
  orgId: string | undefined,
): NativeSubHireStats | undefined {
  const enabled = !!orgId;
  const nowBucket = enabled ? Math.floor(Date.now() / MINUTE) * MINUTE : 0;
  const monthStart = enabled ? new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime() : 0;
  return useAuthedQuery(
    api.dashboardSubHire.bundle,
    enabled ? { orgId: orgId!, now: nowBucket, monthStart } : "skip",
  ) as NativeSubHireStats | undefined;
}
