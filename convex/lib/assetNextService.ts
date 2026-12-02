import type { QueryCtx } from "../_generated/server";
import { currentCycleIndex, dueDateForCycle } from "./serviceScheduleCore";

/**
 * A unit's NEXT SERVICE date for the Assets list's `Next due` column (`Service 5d overdue`), derived on
 * read from the model's active `serviceSchedules` (interval + anchor, never stored per unit):
 *
 *  - before the anchor: the anchor itself;
 *  - otherwise the CURRENT cycle's due date (<= now, so it reads overdue / today) UNLESS this unit has
 *    already been checked off on that cycle's generated record, in which case the next cycle's date.
 *
 * The earliest across the model's schedules wins. Bounded: a model has a handful of schedules; each is
 * one indexed record lookup plus one check-off lookup. Every `by_cuid`-free read here is org-checked.
 */
const SCHEDULES_PER_MODEL = 5;

export interface NextService {
  date: number;
  /** The schedule's own name (`Annual service`). */
  name: string;
}

export function pickEarliest(a: NextService | null, b: NextService): NextService {
  return a == null || b.date < a.date ? b : a;
}

async function checkedOffThisCycle(ctx: QueryCtx, orgId: string, scheduleId: string, dueMs: number, assetId: string): Promise<boolean> {
  const record = await ctx.db
    .query("maintenanceRecords")
    .withIndex("by_serviceScheduleId_scheduledDate", (q) => q.eq("serviceScheduleId", scheduleId).eq("scheduledDate", dueMs))
    .first();
  if (!record || record.organizationId !== orgId) return false;
  const rows = await ctx.db
    .query("maintenanceRecordAssets")
    .withIndex("by_maintenanceRecordId_assetId", (q) => q.eq("maintenanceRecordId", record.id).eq("assetId", assetId))
    .take(5);
  return rows.some((r) => r.kind === "CHECKOFF" && r.completedAt != null);
}

export async function nextServiceFor(ctx: QueryCtx, orgId: string, modelId: string, assetId: string, now: number): Promise<NextService | null> {
  const schedules = await ctx.db
    .query("serviceSchedules")
    .withIndex("by_organizationId_modelId", (q) => q.eq("organizationId", orgId).eq("modelId", modelId))
    .take(SCHEDULES_PER_MODEL);
  let best: NextService | null = null;
  for (const s of schedules) {
    if (s.isActive === false || !(s.intervalMonths >= 1)) continue;
    const k = currentCycleIndex(s.anchorDate, s.intervalMonths, now);
    if (k === null) {
      best = pickEarliest(best, { date: s.anchorDate, name: s.name });
      continue;
    }
    const current = dueDateForCycle(s.anchorDate, s.intervalMonths, k);
    const done = await checkedOffThisCycle(ctx, orgId, s.id, current, assetId);
    best = pickEarliest(best, { date: done ? dueDateForCycle(s.anchorDate, s.intervalMonths, k + 1) : current, name: s.name });
  }
  return best;
}
