"use client";

import { createContext, useContext, useEffect, useMemo } from "react";
import { useConvex, useConvexAuth } from "convex/react";

import { api } from "../../../../convex/_generated/api";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useServerQuery } from "@/hooks/use-server-query";
import type { FailureRate, ModelAssetExtra } from "@/lib/model-record";
import { getModelFailureAnalytics } from "@/server/check-records";

/**
 * A list tab tells the page how many rows are ticked, so the phone's sticky `+ New asset` steps aside
 * for the bulk bar (they would otherwise stack at the same spot above the bottom nav).
 */
export const SelectionReportContext = createContext<(count: number) => void>(() => {});
export function useReportSelection(count: number) {
  const report = useContext(SelectionReportContext);
  useEffect(() => {
    report(count);
    return () => report(0);
  }, [count, report]);
}

/** The one-shot model read the page is built on (`models.detail`). */
export type ModelDetail = NonNullable<(typeof api.models.detail)["_returnType"]>;
export type ModelAsset = ModelDetail["assets"][number];
export type ModelBulk = ModelDetail["bulkAssets"][number];
/** `scheduleBoard.modelFree`: the strip's cells + who holds the model today. */
export type ModelFree = (typeof api.scheduleBoard.modelFree)["_returnType"];

/** The per-unit derived columns (next due, the job a unit is out on) for this model's units. Capped server-side at 100. */
export function useModelExtras(orgId: string | undefined, ids: string[]): Record<string, ModelAssetExtra> {
  const key = ids.join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the identity of `ids`
  const stable = useMemo(() => ids.slice(0, 100), [key]);
  const extras = useAuthedQuery(api.assets.rowExtras, orgId && stable.length > 0 ? { orgId, ids: stable } : "skip");
  return (extras as Record<string, ModelAssetExtra> | undefined) ?? {};
}

interface AnalyticsItem {
  checkItemId: string;
  label: string;
  totalChecks: number;
  failCount: number;
  failRate: number;
}

export interface CheckFailure extends FailureRate {
  id: string;
  failed: number;
  of: number;
}

/** Failure rates for the model's checks, highest first (shared by Overview's Reliability and the Checks tab). */
export function useModelFailures(orgId: string | undefined, modelId: string): { failures: CheckFailure[]; isLoading: boolean } {
  const { data, isLoading } = useServerQuery({
    queryKey: ["model-failure-analytics", orgId, modelId],
    queryFn: () => getModelFailureAnalytics(modelId),
  });
  const failures = useMemo(
    () =>
      ((data ?? []) as AnalyticsItem[])
        .filter((i) => i.totalChecks > 0)
        .map((i) => ({ id: i.checkItemId, label: i.label, pct: Math.round(i.failRate * 100), failed: i.failCount, of: i.totalChecks }))
        .sort((a, b) => b.pct - a.pct),
    [data],
  );
  return { failures, isLoading };
}

/** Bookings of this model over the next `days` (one-shot, like the old calendar). `from` must be a stable timestamp. */
export function useModelBookings(orgId: string | undefined, modelId: string, from: number, days: number) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const startMs = new Date(from).setHours(0, 0, 0, 0);
  const endMs = startMs + days * 86_400_000;
  return useServerQuery({
    queryKey: ["model-bookings-ahead", orgId, modelId, startMs, endMs],
    queryFn: () => convex.query(api.availability.modelBookings, { orgId: orgId!, modelId, startMs, endMs }),
    enabled: !!orgId && isAuthenticated,
  });
}

const DAY_MS = 86_400_000;
/** Today plus the 14 days the strip shows: the first day is `heldFor`'s "today", the strip starts tomorrow. */
export const FREE_STRIP_DAYS = 14;

/**
 * The model's free units per day and who holds it today: `scheduleBoard.modelFree`, the Gear grid's own row
 * (one availability formula; the cap lives server-side). One-shot, like the bookings read. `from` must be a
 * stable timestamp (`useStableNow`), never `Date.now()`.
 */
export function useModelFree(orgId: string | undefined, modelId: string, from: number) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const startMs = Math.floor(from / DAY_MS) * DAY_MS;
  return useServerQuery({
    queryKey: ["model-free-strip", orgId, modelId, startMs],
    queryFn: () => convex.query(api.scheduleBoard.modelFree, { orgId: orgId!, modelId, startMs, days: FREE_STRIP_DAYS + 1 }),
    enabled: !!orgId && isAuthenticated,
  });
}
