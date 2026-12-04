/**
 * The Equipment table's accessory rows (spec §7.2) over the ONE accessory plan. An accessory row is a child line;
 * the PLAN on its parent line is the authority (`updateAccessoryPlanNative` replaces the whole plan), so every
 * inline change here is "the parent's plan, minus or plus this one accessory", sent through the same write the
 * `Edit accessories` dialog uses. Pure and React-free.
 */
import type { LineItemData } from "@/components/projects/equipment-row-types";
import type { AccessoryPlanInput } from "@/hooks/use-line-item-writes";

type Plan = NonNullable<LineItemData["accessoryPlan"]>;

/** The plan identity of an accessory child: its bulk asset, or its free-text key. `null` = a serial accessory (not plan-driven). */
export function accessoryKeyOf(child: Pick<LineItemData, "bulkAssetId" | "customAccessoryKey">): string | null {
  return child.bulkAssetId ?? child.customAccessoryKey ?? null;
}

/** DEFAULT unless stamped OPTIONAL (an unstamped child predates the tier and was always a default). */
export function accessoryTierOf(child: Pick<LineItemData, "accessoryInclusion">): "DEFAULT" | "OPTIONAL" {
  return child.accessoryInclusion === "OPTIONAL" ? "OPTIONAL" : "DEFAULT";
}

/** A free-text accessory added for THIS line only (lives in `plan.custom`, not the catalog). */
export function isLineCustomAccessory(plan: Plan | null | undefined, key: string | null): boolean {
  return key != null && !!plan?.custom?.some((c) => c.key === key);
}

/** Per-parent quantity: the child's quantity divided by the parent's (`×2 per unit`), never below 1. */
export function perParentQuantity(child: Pick<LineItemData, "quantity">, parent: Pick<LineItemData, "quantity">): number {
  const parentQty = parent.quantity > 0 ? parent.quantity : 1;
  return Math.max(1, Math.round(child.quantity / parentQty));
}

export function planInputOf(plan: Plan | null | undefined): AccessoryPlanInput {
  return {
    excluded: [...(plan?.excluded ?? [])],
    added: [...(plan?.added ?? [])],
    excludedReasons: [...(plan?.excludedReasons ?? [])],
    ...(plan?.custom?.length ? { custom: [...plan.custom] } : {}),
  };
}

/**
 * The plan after taking ONE accessory child off: a DEFAULT is excluded WITH a reason (a blank reason is refused by
 * the caller's dialog, never invented here), an OPTIONAL that was added is un-added, a free-text accessory for this
 * line is dropped. `null` when the child is not plan-driven (a serial accessory) so the caller offers the editor.
 */
export function planAfterRemoving(
  plan: Plan | null | undefined,
  child: Pick<LineItemData, "bulkAssetId" | "customAccessoryKey" | "accessoryInclusion">,
  reason: string,
): AccessoryPlanInput | null {
  const key = accessoryKeyOf(child);
  if (!key) return null;
  const next = planInputOf(plan);
  if (isLineCustomAccessory(plan, key)) {
    const custom = (next.custom ?? []).filter((c) => c.key !== key);
    return { ...next, custom: custom.length ? custom : undefined };
  }
  if (accessoryTierOf(child) === "OPTIONAL") return { ...next, added: next.added.filter((a) => a.bulkAssetId !== key) };
  if (next.excluded.includes(key)) return next;
  return {
    ...next,
    excluded: [...next.excluded, key],
    excludedReasons: [...(next.excludedReasons ?? []), { bulkAssetId: key, reason }],
  };
}

/** The plan after a removed default comes back: out of `excluded` and its reason dropped. */
export function planAfterPuttingBack(plan: Plan | null | undefined, key: string): AccessoryPlanInput {
  const next = planInputOf(plan);
  return {
    ...next,
    excluded: next.excluded.filter((k) => k !== key),
    excludedReasons: (next.excludedReasons ?? []).filter((r) => r.bulkAssetId !== key),
  };
}

/** Does taking this accessory off need a typed reason? Only a DEFAULT from the catalog does. */
export function removalNeedsReason(
  plan: Plan | null | undefined,
  child: Pick<LineItemData, "bulkAssetId" | "customAccessoryKey" | "accessoryInclusion">,
): boolean {
  const key = accessoryKeyOf(child);
  return key != null && !isLineCustomAccessory(plan, key) && accessoryTierOf(child) === "DEFAULT";
}

export interface RemovedAccessory {
  key: string;
  name: string;
  reason: string;
}

/** The defaults taken off this line, with the reason each carries (`Removed · reason`), named by `nameOf`. */
export function removedAccessoriesOf(plan: Plan | null | undefined, nameOf: (key: string) => string): RemovedAccessory[] {
  return (plan?.excluded ?? []).map((key) => ({
    key,
    name: nameOf(key),
    reason: plan?.excludedReasons?.find((r) => r.bulkAssetId === key)?.reason ?? "",
  }));
}

/**
 * How many OPTIONAL catalog accessories of this line's model the line has not taken up (`Edit accessories · 2
 * optional not added`). Derived from the model's optional keys and the line's own plan: a key already in
 * `plan.added` is on the job, so it is not counted. A line with no plan simply has none added.
 */
export function optionalNotAddedCount(optionalKeys: readonly string[] | undefined, plan: Plan | null | undefined): number {
  if (!optionalKeys?.length) return 0;
  const added = new Set((plan?.added ?? []).map((a) => a.bulkAssetId));
  return optionalKeys.filter((k) => !added.has(k)).length;
}
