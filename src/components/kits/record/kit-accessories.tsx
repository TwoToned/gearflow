"use client";

import { useMemo } from "react";

import { ModelAccessoriesManager, type AccessoryRow } from "@/components/assets/model-accessories-manager";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { api } from "../../../../convex/_generated/api";

/**
 * The kit's Default / Optional accessories ("extras"): stock items (bulk assets) or typed names, never
 * priced. Reads `kitAccessories.listByKit` live; edit controls are absent without `kit:update` (the
 * server re-checks). Adds, edits and removes announce one toast with the exact Undo
 * (`useKitAccessoryWrites`). Shares the model page's manager, with a kit owner.
 */
export function KitAccessories({ kitId, orgId, canEdit }: { kitId: string; orgId: string | undefined; canEdit: boolean }) {
  const rows = useAuthedQuery(api.kitAccessories.listByKit, orgId ? { orgId, kitId } : "skip");
  const stockIds = useMemo(() => (rows ?? []).flatMap((r) => (r.bulkAssetId ? [r.bulkAssetId] : [])), [rows]);
  const stock = useAuthedQuery(api.bulkAssets.listByIds, orgId && stockIds.length > 0 ? { orgId, ids: stockIds } : "skip");
  const accessories = useMemo<AccessoryRow[]>(() => {
    const byId = new Map((stock ?? []).map((b) => [b.id, b] as const));
    return (rows ?? []).map((r) => {
      const b = r.bulkAssetId ? byId.get(r.bulkAssetId) : undefined;
      return { id: r.id, quantity: r.quantity, inclusion: r.inclusion, label: r.name ?? b?.assetTag ?? "Stock item" };
    });
  }, [rows, stock]);

  if (!orgId || rows === undefined) return null;
  return (
    <section className="space-y-2 border-t border-line pt-3" aria-label="Accessories">
      <ModelAccessoriesManager owner={{ kind: "kit", id: kitId }} accessories={accessories} canEdit={canEdit} />
    </section>
  );
}
