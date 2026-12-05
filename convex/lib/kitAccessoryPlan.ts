import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import { kitAccessoriesOf, kitCustomAccessoryKey, type AccessoryPlan } from "./fulfillment";

/**
 * A kit line's `accessoryPlan` may only name THIS kit's own extras: a stock row's `bulkAssetId`, or a free-text row's
 * `k:<rowId>` key (`kitCustomAccessoryKey`). `excluded`, `added` and `excludedReasons` keys are checked against the
 * kit's rows (org-checked, bounded read), so a browser-direct caller cannot smuggle a foreign kit's key or an arbitrary
 * bulk asset onto the line. A per-line free-text extra (`plan.custom`) may not reuse one of the kit's own keys.
 */
export async function assertKitAccessoryPlanKeys(
  ctx: MutationCtx,
  organizationId: string,
  kitId: string,
  plan: AccessoryPlan | null | undefined,
): Promise<void> {
  if (!plan) return;
  const rows = await kitAccessoriesOf(ctx, organizationId, kitId);
  const allowed = new Set(rows.map((r) => (r.bulkAssetId ?? kitCustomAccessoryKey(r.id))));
  const named = [...plan.excluded, ...plan.added.map((a) => a.bulkAssetId), ...(plan.excludedReasons ?? []).map((r) => r.bulkAssetId)];
  const foreign = named.find((k) => !allowed.has(k));
  if (foreign !== undefined) {
    throw new ConvexError({ code: "NOT_A_KIT_ACCESSORY", message: "That accessory is not one of this kit's own extras." });
  }
  if ((plan.custom ?? []).some((c) => allowed.has(c.key))) {
    throw new ConvexError({ code: "NOT_A_KIT_ACCESSORY", message: "A custom accessory cannot reuse one of this kit's own extra keys." });
  }
}
