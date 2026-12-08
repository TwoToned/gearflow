/**
 * Internal lines — the ONE home for what "internal" means (R-3.1).
 *
 * An INTERNAL line is gear the operator uses on a job that the client never sees and is never billed for: the
 * rigging kit, the spare desk, the crew's own laptops. It stays ordinary gear for everything physical: stock
 * demand, availability, overbookings, warehouse prep / pack / deploy and returns all treat it exactly like any
 * other line (no stock or warehouse reader learns this predicate). It leaves the client-facing side only:
 * quote and invoice documents, the client view, finance lines and revenue.
 *
 * The flag is `internal: true` on a `projectLineItems`, `projectGroups`, `projectCategories` or `subHireItems`
 * row. Stored ONLY as `true`; "off" is an ABSENT field, never `false`. No backfill.
 *
 * It is INHERITED, nearest source first (the verdict reports which one):
 *  1. the line's own flag                      -> "line"
 *  2. its Project Group's flag                 -> "group"
 *  3. its category's flag (the line's own, or its group's category) -> "category"
 *  4. its parent (kit member, accessory of a member) is internal      -> "parent"
 * A kit member or accessory child is internal when its parent line is, recursively (cycle-safe).
 *
 * Who reads: every client-facing reader asks `buildInternalIndex(...)` once per read, then `index.line(id)`;
 * nobody re-tests `line.internal` itself. Who writes: `convex/lineItemInternalWrites.ts` (and, for
 * warehouse adds, `convex/warehouseInternalWrites.ts`) are the ONLY
 * writers of the flag, and it uses `canBeMarkedInternal` to decide which lines may carry it.
 *
 * Pure and ctx-free so `src/` imports it directly.
 */

import { isTextLine } from "./textLine";

export type InternalSource = "line" | "group" | "category" | "parent";

export interface InternalVerdict {
  internal: boolean;
  source: InternalSource | null;
}

export interface InternalLineInput {
  id: string;
  internal?: boolean | null;
  groupId?: string | null;
  categoryId?: string | null;
  parentLineItemId?: string | null;
}

export interface InternalGroupInput {
  id: string;
  internal?: boolean | null;
  categoryId?: string | null;
}

export interface InternalCategoryInput {
  id: string;
  internal?: boolean | null;
}

export interface InternalIndex {
  line(id: string): InternalVerdict;
  group(id: string): InternalVerdict;
  category(id: string): boolean;
  /** Ids of lines that are internal by ANY source. */
  internalLineIds: ReadonlySet<string>;
  /** Ids of groups that are internal by their own flag or their category's. */
  internalGroupIds: ReadonlySet<string>;
}

const NOT_INTERNAL: InternalVerdict = { internal: false, source: null };

/** Is a stored flag on? Only `true` counts; absent / false / null are all off. The ONE test. */
export function isInternalFlag(v: unknown): boolean {
  return v === true;
}

export function buildInternalIndex(
  lines: readonly InternalLineInput[],
  groups: readonly InternalGroupInput[],
  categories: readonly InternalCategoryInput[],
): InternalIndex {
  const lineById = new Map(lines.map((l) => [l.id, l]));
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const internalCategories = new Set(categories.filter((c) => isInternalFlag(c.internal)).map((c) => c.id));

  const groupVerdict = (id: string): InternalVerdict => {
    const g = groupById.get(id);
    if (!g) return NOT_INTERNAL;
    if (isInternalFlag(g.internal)) return { internal: true, source: "group" };
    if (g.categoryId && internalCategories.has(g.categoryId)) return { internal: true, source: "category" };
    return NOT_INTERNAL;
  };

  const sectionVerdict = (l: InternalLineInput): InternalVerdict | null => {
    const g = l.groupId ? groupById.get(l.groupId) : undefined;
    if (g && isInternalFlag(g.internal)) return { internal: true, source: "group" };
    const viaCategory = (l.categoryId && internalCategories.has(l.categoryId)) || (g?.categoryId && internalCategories.has(g.categoryId));
    return viaCategory ? { internal: true, source: "category" } : null;
  };
  const ownOrContainerVerdict = (l: InternalLineInput): InternalVerdict | null =>
    isInternalFlag(l.internal) ? { internal: true, source: "line" } : sectionVerdict(l);
  const parentVerdict = (l: InternalLineInput, visiting: Set<string>): InternalVerdict =>
    l.parentLineItemId && lineVerdict(l.parentLineItemId, visiting).internal ? { internal: true, source: "parent" } : NOT_INTERNAL;

  const cache = new Map<string, InternalVerdict>();
  let cutCycle = false;
  const lineVerdict = (id: string, visiting: Set<string>): InternalVerdict => {
    const hit = cache.get(id);
    if (hit) return hit;
    const l = lineById.get(id);
    if (!l) return NOT_INTERNAL;
    if (visiting.has(id)) {
      cutCycle = true;
      return NOT_INTERNAL;
    }
    visiting.add(id);
    const verdict = ownOrContainerVerdict(l) ?? parentVerdict(l, visiting);
    visiting.delete(id);
    // A verdict reached by cutting a cycle is path-dependent: don't cache it.
    if (!cutCycle) cache.set(id, verdict);
    if (visiting.size === 0) cutCycle = false;
    return verdict;
  };

  const internalLineIds = new Set<string>();
  for (const l of lines) if (lineVerdict(l.id, new Set()).internal) internalLineIds.add(l.id);
  const internalGroupIds = new Set<string>();
  for (const g of groups) if (groupVerdict(g.id).internal) internalGroupIds.add(g.id);

  return {
    line: (id) => lineVerdict(id, new Set()),
    group: groupVerdict,
    category: (id) => internalCategories.has(id),
    internalLineIds,
    internalGroupIds,
  };
}

export interface InternalMarkable {
  type?: string | null;
  isCustomItem?: boolean | null;
  subHireId?: string | null;
  isKitChild?: boolean | null;
  parentLineItemId?: string | null;
  isOptional?: boolean | null;
  chargeAsExtra?: boolean | null;
}

export type InternalMarkCheck =
  | { ok: true }
  | { ok: false; code: "INTERNAL_TYPE_NOT_ALLOWED" | "INTERNAL_OPTIONAL_CONFLICT" | "INTERNAL_INHERITED"; message: string };

function typeAllowed(line: InternalMarkable): boolean {
  if (line.subHireId) return false;
  return (line.type ?? "EQUIPMENT") === "EQUIPMENT" || line.isCustomItem === true;
}

/** May this line carry its OWN `internal` flag? Refusals name the fix. */
export function canBeMarkedInternal(line: InternalMarkable): InternalMarkCheck {
  if (line.isKitChild === true || line.parentLineItemId) {
    return {
      ok: false,
      code: "INTERNAL_INHERITED",
      message: "This item belongs to a kit or has a parent line, so it follows its parent. Mark the parent line Internal instead.",
    };
  }
  if (!typeAllowed(line)) {
    return {
      ok: false,
      code: "INTERNAL_TYPE_NOT_ALLOWED",
      message: "Only gear and custom items can be Internal. Sales, services, labour, transport, other charges and sub-hires cannot.",
    };
  }
  if (line.isOptional === true || line.chargeAsExtra === true) {
    return {
      ok: false,
      code: "INTERNAL_OPTIONAL_CONFLICT",
      message: "An Optional or Charge-as-extra line is offered to the client, so it cannot be Internal. Turn that off first.",
    };
  }
  return { ok: true };
}

/**
 * May this line sit inside an Internal section (a group or category marked Internal)? Never an Optional or
 * Charge-as-extra line (the client is offered those). Gear the flag could mark,
 * a text line, a kit / accessory child (it follows its parent), or a sub-hire line already stamped internal.
 */
export function mayLiveInInternalSection(line: InternalMarkable & { internal?: boolean | null }): boolean {
  if (line.isKitChild === true || line.parentLineItemId) return true;
  if (line.isOptional === true || line.chargeAsExtra === true) return false;
  if (isTextLine(line)) return true;
  if (line.subHireId) return isInternalFlag(line.internal);
  return typeAllowed(line);
}
