/**
 * The deploy gate's reason scope (docs/designs/scanner-run-mode.md §5, decision Q8): after a DEFAULT accessory is left
 * behind with a reason, `Every <model> on this job` leaves the SAME accessory behind on every other line of the same
 * model that has not packed it yet. Pure: which lines qualify. The write is the existing `setAccessoryExcludedNative`
 * per line (its own audit row and exact Undo), never a new one.
 */
export type LeaveScope = "one" | "model" | "all";

interface ScopeChild {
  id: string;
  childKind?: string | null;
  bulkAssetId: string | null;
  status: string;
  prepStatus: string | null;
}
interface ScopeLine {
  id: string;
  modelId: string | null;
  isKitChild?: boolean;
  kitId?: string | null;
  childLineItems?: ScopeChild[];
}

/** An accessory child that can still be skipped: not cancelled, not packed, not out or back. */
const stillToPick = (c: ScopeChild) =>
  c.status !== "CANCELLED" && c.status !== "CHECKED_OUT" && c.status !== "RETURNED" && c.prepStatus !== "PACKED";

/** The stock accessory (bulk asset) a gate row names, or null when it can't be skipped on the plan (a free-text one). */
export function gateRowAccessoryId(lines: readonly ScopeLine[], parentId: string, accessoryLineId: string): string | null {
  const parent = lines.find((l) => l.id === parentId);
  return parent?.childLineItems?.find((c) => c.id === accessoryLineId)?.bulkAssetId ?? null;
}

/**
 * Other lines of the parent's model (top-level, not a kit) whose same stock accessory is still to pick. `exceptIds` are
 * lines the gate itself decides (they are never written twice).
 */
export function sameModelLeaveTargets(
  lines: readonly ScopeLine[], parentId: string, accessoryLineId: string, exceptIds: ReadonlySet<string> = new Set(),
): Array<{ lineId: string; accessoryId: string }> {
  const parent = lines.find((l) => l.id === parentId);
  const accessoryId = gateRowAccessoryId(lines, parentId, accessoryLineId);
  if (!parent?.modelId || !accessoryId) return [];
  return lines
    .filter((l) => l.id !== parentId && !exceptIds.has(l.id) && !l.isKitChild && !l.kitId && l.modelId === parent.modelId)
    .filter((l) => (l.childLineItems ?? []).some((c) => c.childKind === "ACCESSORY" && c.bulkAssetId === accessoryId && stillToPick(c)))
    .map((l) => ({ lineId: l.id, accessoryId }));
}
