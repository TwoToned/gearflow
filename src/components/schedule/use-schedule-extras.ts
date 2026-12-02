"use client";

import { api } from "../../../convex/_generated/api";
import { useAuthedQuery } from "@/hooks/use-authed-query";

/** What the job sheet adds to the board row: the truck, the client contact and (job-cost line only) the value. */
export interface JobSheetFacts {
  truck: string | null;
  contact: string | null;
  value?: { total: number };
}

/** One sub-hire item asked of a supplier for a model (order still draft or confirmed). No money. */
export interface SubHireRequest {
  modelId: string;
  orderId: string;
  orderNumber: string;
  status: "DRAFT" | "CONFIRMED";
  supplierName: string | null;
  quantity: number;
  startMs: number;
  endMs: number;
}

/** A point read for the OPENED job only (not a per-row field of the bounded jobs sweep). */
export function useJobSheetFacts(orgId: string | undefined, projectId: string | undefined): JobSheetFacts | undefined {
  return useAuthedQuery(api.scheduleBoard.jobSheetFacts, orgId && projectId ? { orgId, projectId } : "skip") as JobSheetFacts | undefined;
}

/** Sub-hire requests over the URL's range (args are the range's first and last ms: a stable key), only while a model-day sheet is open. */
export function useSubHireRequests(orgId: string | undefined, range: { startMs: number; endMs: number }, on: boolean): SubHireRequest[] | undefined {
  const r = useAuthedQuery(api.scheduleBoard.subHireRequests, orgId && on ? { orgId, ...range } : "skip") as { rows: SubHireRequest[] } | undefined;
  return r?.rows;
}
