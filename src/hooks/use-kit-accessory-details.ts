"use client";

/**
 * A kit's Default/Optional extras shaped like a model's accessory catalog rows, so the ONE accessory picker
 * (`AccessorySelectionFields`, `useAccessoryPlanEditor`, `derivePlanToSave`) serves kit lines unchanged. A row's
 * `bulkAssetId` is its PLAN key: the stock item's own id, or `kitCustomAccessoryKey(rowId)` for a typed extra
 * (the same key `assertKitAccessoryPlanKeys` checks server-side).
 */

import { useMemo } from "react";
import { useConvexAuth, useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { kitCustomAccessoryKey } from "../../convex/lib/fulfillment";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useActiveOrganization } from "@/lib/auth-client";
import type { ModelAccessoryDetail } from "@/server/line-items";

type KitExtraRow = FunctionReturnType<typeof api.kitAccessories.listByKit>[number];

/** Pure: shape the kit's rows (and the stock items' tags) as picker rows. */
export function kitExtrasAsDetails(rows: readonly KitExtraRow[], stockTagById: ReadonlyMap<string, string>): ModelAccessoryDetail[] {
  return rows.map((r) => {
    const label = r.name ?? (r.bulkAssetId ? stockTagById.get(r.bulkAssetId) : undefined) ?? "Stock item";
    return {
      id: r.id,
      bulkAssetId: r.bulkAssetId ?? kitCustomAccessoryKey(r.id),
      quantity: r.quantity,
      inclusion: r.inclusion === "OPTIONAL" ? "OPTIONAL" : "DEFAULT",
      assetTag: label,
      modelName: label,
    };
  });
}

/** The kit's extras as picker rows; `undefined` while loading or with no kit. */
export function useKitAccessoryDetails(kitId: string | null | undefined): ModelAccessoryDetail[] | undefined {
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const rows = useAuthedQuery(api.kitAccessories.listByKit, orgId && kitId ? { orgId, kitId } : "skip");
  const stockIds = useMemo(() => (rows ?? []).flatMap((r) => (r.bulkAssetId ? [r.bulkAssetId] : [])), [rows]);
  const stock = useAuthedQuery(api.bulkAssets.listByIds, orgId && stockIds.length > 0 ? { orgId, ids: stockIds } : "skip");
  return useMemo(() => {
    if (!rows) return undefined;
    return kitExtrasAsDetails(rows, new Map((stock ?? []).map((b) => [b.id, b.assetTag] as const)));
  }, [rows, stock]);
}

/** Which of these kits have at least one extra: gates the row's `Edit accessories` (absent, never disabled, when
 *  the kit has none). One live read per distinct kit on the job. */
export function useKitsWithAccessories(orgId: string | undefined, kitIds: readonly string[]): ReadonlySet<string> {
  const { isAuthenticated } = useConvexAuth();
  const queries = useMemo(() => {
    const out: Record<string, { query: typeof api.kitAccessories.listByKit; args: { orgId: string; kitId: string } }> = {};
    if (!orgId || !isAuthenticated) return out;
    for (const kitId of new Set(kitIds)) out[kitId] = { query: api.kitAccessories.listByKit, args: { orgId, kitId } };
    return out;
  }, [orgId, isAuthenticated, kitIds]);
  const results = useQueries(queries);
  return useMemo(() => {
    const has = new Set<string>();
    for (const [kitId, r] of Object.entries(results)) if (Array.isArray(r) && r.length > 0) has.add(kitId);
    return has;
  }, [results]);
}
