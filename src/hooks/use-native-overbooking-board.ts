"use client";

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { api } from "../../convex/_generated/api";

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE = 60_000;

export interface OverbookingProjectRef {
  id: string;
  name: string;
  projectNumber: string;
}

interface OverbookingGearRow {
  modelId: string;
  modelName: string;
  qty: number;
  spanStart: number;
  spanEnd: number;
  projects: OverbookingProjectRef[];
  /** Each job's own shortfall on this row (sums to `qty`). */
  jobShorts?: { projectId: string; qty: number }[];
  /** Hard rows only: the sub-hire items already requested that cover this model in this window. */
  cover?: OverbookingCover[];
}

export interface OverbookingCover {
  orderId: string;
  orderNumber: string;
  status: "DRAFT" | "CONFIRMED";
  supplierName: string | null;
  quantity: number;
}

/** WS11 (#950) — `contributingSaleLines` supersedes the old per-bulk-asset-row
 *  `contributingBulkAssets` shape now that Model.saleStockQuantity is the real
 *  per-model sale-stock pool. */
interface OverbookingSaleStockContributingLine {
  lineItemId: string;
  projectId: string;
  projectName: string;
  projectNumber: string;
  quantity: number;
}

interface OverbookingSaleStockRow {
  modelId: string;
  modelName: string;
  shortfallQty: number;
  contributingSaleLines: OverbookingSaleStockContributingLine[];
}

interface OverbookingMissingCrewRow {
  serviceId: string;
  projectId: string;
  projectName: string;
  projectNumber: string;
  title: string;
  date: number | null;
  endDate: number | null;
  crewCountRequired: number;
  /** The worst day's filled count (an assignment fills only the days it covers). */
  assignedCount: number;
  shortfall: number;
  /** Each short day of the run (UTC midnight), named on the row as `Tue, Wed short`. */
  shortDays: { day: number; shortfall: number }[];
}

interface OverbookingUnconfirmedCrewRow {
  assignmentId: string;
  crewMemberId: string;
  projectId: string;
  projectName: string;
  projectNumber: string;
  startDate: number | null;
  status: string;
  /** `First Last`; absent for a caller who cannot read crew. */
  crewMemberName?: string;
}

interface OverbookingDoubleBookingRow {
  crewMemberId: string;
  /** `First Last`; absent for a caller who cannot read crew. */
  crewMemberName?: string;
  severity: "hard" | "soft";
  label: string;
  a: { assignmentId: string; projectId: string; projectName: string; projectNumber: string; startDate: number | null; endDate: number | null };
  b: { assignmentId: string; projectId: string; projectName: string; projectNumber: string; startDate: number | null; endDate: number | null } | null;
}

export interface OverbookingBoardData {
  range: { start: number; end: number };
  gearHard: OverbookingGearRow[];
  gearPencilled: OverbookingGearRow[];
  saleStockToProcure: OverbookingSaleStockRow[];
  servicesMissingCrew: OverbookingMissingCrewRow[];
  unconfirmedCrew: OverbookingUnconfirmedCrewRow[];
  crewDoubleBookings: OverbookingDoubleBookingRow[];
}

/**
 * overbookingBoard.bundle — the full Overbookings & Gaps board, reactive.
 * `rangeDays` is minute-bucketed against "now" so the subscription key stays
 * stable within a minute (queries can't read the clock themselves, same
 * convention as `use-native-dashboard.ts`).
 */
export function useNativeOverbookingBoard(
  orgId: string | undefined,
  rangeDays: number,
): { data: OverbookingBoardData | undefined; isLoading: boolean } {
  const enabled = !!orgId;
  const nowBucket = enabled ? Math.floor(Date.now() / MINUTE) * MINUTE : 0;
  const rangeEnd = enabled ? nowBucket + rangeDays * DAY_MS : 0;
  const data = useAuthedQuery(
    api.overbookingBoard.bundle,
    enabled ? { orgId: orgId!, rangeStart: nowBucket, rangeEnd } : "skip",
  ) as OverbookingBoardData | undefined;
  return { data, isLoading: enabled && data === undefined };
}

/**
 * The strip's counts per window (`overbookingBoard.windowCounts`: the same board computed for 7, 30 and 90 days),
 * keyed by day count. `rangeStart` is minute-bucketed like the bundle, so the subscription key is stable.
 */
export function useOverbookingWindowCounts(orgId: string | undefined): Record<string, number> | undefined {
  const rangeStart = orgId ? Math.floor(Date.now() / MINUTE) * MINUTE : 0;
  return useAuthedQuery(api.overbookingBoard.windowCounts, orgId ? { orgId, rangeStart } : "skip") as Record<string, number> | undefined;
}
