/**
 * Client-side mirror of `assertLineOwnsAccessoryPlan` (convex/lineItemWrites.ts)
 * — gates the "Edit accessories" menu entry the same way the server gates
 * `updateAccessoryPlanNative` itself: a top-level equipment line (not an
 * accessory/kit child), with a model, asset or kit (that has extras) to resolve accessories from, that
 * hasn't deployed yet ("office decides, warehouse verifies"). UX-only — the
 * server re-validates on save regardless of what this returns.
 *
 * For KIT lines the gate is deliberately STRICTER than the server's `assertLineOwnsAccessoryPlan` (which accepts any
 * kit line): the verb is offered only when the kit has extras, or the line already carries accessory state
 * (ACCESSORY children / `removedAccessories`, e.g. after the kit's extras were all deleted), so a stale line keeps
 * its editor.
 */
type PlanOwnerFacts = Parameters<typeof canEditAccessoryPlan>[0];

/** The line already carries accessory state (children or taken-off defaults), whatever the kit's list says now. */
function hasAccessoryState(item: PlanOwnerFacts): boolean {
  return (item.childLineItems ?? []).some((k) => k.childKind === "ACCESSORY") || (item.removedAccessories?.length ?? 0) > 0;
}

/** Has something to resolve accessories from: a model/asset, a kit that has extras, or a free-text item. */
function hasCatalogSource(item: PlanOwnerFacts): boolean {
  if (item.modelId || item.assetId) return true;
  if (item.kitId) return !!item.kitHasAccessories || hasAccessoryState(item);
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
  /** Accessory state already on the line (read only for kit lines). */
  childLineItems?: ReadonlyArray<{ childKind?: string | null }> | null;
  removedAccessories?: ReadonlyArray<unknown> | null;
}): boolean {
  if (item.isKitChild || item.childKind) return false;
  if (item.subHireId) return false; // sub-hire lines have no catalog accessory config to resolve
  if (!hasCatalogSource(item)) return false;
  if ((item.checkedOutQuantity ?? 0) > 0 || item.status === "CHECKED_OUT") return false;
  return true;
}
