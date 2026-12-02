"use client";

import { api } from "../../../../convex/_generated/api";
import { useAssetCheckRecords } from "@/components/assets/asset-checks-tab";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useIsMobile } from "@/hooks/use-mobile";
import { useStableNow } from "@/hooks/use-stable-now";
import { laneWindow } from "@/lib/asset-record";
import { useAssetBookings } from "./asset-availability-tab";

/**
 * The counts the tab strip shows on Availability (bookings in the strip's window), Checks (results on
 * record) and Notes (open discussions). Each is the same read its tab opens, so a count and its tab agree;
 * a count that has not arrived is absent, never zero.
 */
export function useAssetTabCounts(orgId: string | undefined, assetId: string): { availability?: number; checks?: number; notes?: number } {
  const now = useStableNow();
  const weeks = useIsMobile() ? 4 : 8;
  const win = laneWindow(now, weeks);
  const bookings = useAssetBookings(orgId, assetId, win.start, win.end).data;
  const checks = useAssetCheckRecords(assetId).data;
  const threads = useAuthedQuery(api.collaboration.listThreadCommentCounts, orgId ? { orgId, entityType: "asset", entityId: assetId } : "skip") as Record<string, { open: number }> | undefined;
  return { availability: bookings?.length, checks: checks?.length, notes: threads?.["__entity__"]?.open };
}
