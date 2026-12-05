/**
 * Client-side mirror of `assertLineOwnsAccessoryPlan` (convex/lineItemWrites.ts)
 * — gates the "Edit accessories" menu entry the same way the server gates
 * `updateAccessoryPlanNative` itself: a top-level equipment line (not an
 * accessory/kit child), with a model, asset or kit (that has extras) to resolve accessories from, that
 * hasn't deployed yet ("office decides, warehouse verifies"). UX-only — the
 * server re-validates on save regardless of what this returns.
 */
type PlanOwnerFacts = Parameters<typeof canEditAccessoryPlan>[0];

/** Has something to resolve accessories from: a model/asset, a kit that has extras, or a free-text item. */
function hasCatalogSource(item: PlanOwnerFacts): boolean {
  if (item.modelId || item.assetId) return true;
  if (item.kitId) return !!item.kitHasAccessories;
  return !!item.isCustomItem;
}

export function canEditAccessoryPlan(item: {
  isKitChild?: boolean;
  childKind?: string | null;
  modelId?: string | null;
  assetId?: string | null;
  checkedOutQuantity?: number;
  status?: string;
  subHireId?: string | null;
  /** A free-text item: no catalog entry, but it can still carry custom accessories. */
  isCustomItem?: boolean;
  /** A kit parent line: it owns a plan only when its kit has extras (the server reads the kit's list). */
  kitId?: string | null;
  /** Whether that kit has at least one Default/Optional extra, known where the menu is built. */
  kitHasAccessories?: boolean;
}): boolean {
  if (item.isKitChild || item.childKind) return false;
  if (item.subHireId) return false; // sub-hire lines have no catalog accessory config to resolve
  if (!hasCatalogSource(item)) return false;
  if ((item.checkedOutQuantity ?? 0) > 0 || item.status === "CHECKED_OUT") return false;
  return true;
}
