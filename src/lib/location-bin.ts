/**
 * Location and Bin as two selects over ONE stored field (A21). A bin is a child location,
 * so the asset keeps a single `locationId`: the bin when one is chosen, else the location.
 * This module splits that one id back into the pair the sheet shows. Pure, so it is tested
 * without a form.
 */
export interface PlaceNode {
  id: string;
  name: string;
  parentId?: string | null;
}

const MAX_DEPTH = 8;

/** The top-most ancestor of `id` (the id itself for a top-level place); a cycle or an unknown id stops the walk. */
export function rootPlaceId(places: readonly PlaceNode[], id: string): string {
  const byId = new Map(places.map((p) => [p.id, p]));
  let cur = byId.get(id);
  for (let i = 0; i < MAX_DEPTH && cur?.parentId && byId.has(cur.parentId); i++) cur = byId.get(cur.parentId);
  return cur?.id ?? id;
}

/** The two selects' values for a stored `locationId`. */
export function splitPlace(places: readonly PlaceNode[], locationId: string | undefined): { locationId: string; binId: string } {
  if (!locationId) return { locationId: "", binId: "" };
  const root = rootPlaceId(places, locationId);
  return { locationId: root, binId: root === locationId ? "" : locationId };
}

/** Every place under `rootId` (children, grandchildren ...), labelled by its path below the root. */
export function binOptionsFor(places: readonly PlaceNode[], rootId: string): { id: string; label: string }[] {
  if (!rootId) return [];
  const kids = new Map<string, PlaceNode[]>();
  for (const p of places) if (p.parentId) kids.set(p.parentId, [...(kids.get(p.parentId) ?? []), p]);
  const out: { id: string; label: string }[] = [];
  const walk = (parent: string, trail: string, depth: number) => {
    if (depth > MAX_DEPTH) return;
    for (const k of [...(kids.get(parent) ?? [])].sort((a, b) => a.name.localeCompare(b.name))) {
      const label = trail ? `${trail} / ${k.name}` : k.name;
      out.push({ id: k.id, label });
      walk(k.id, label, depth + 1);
    }
  };
  walk(rootId, "", 0);
  return out;
}

/** The id to store: the bin if one is picked, else the location (or none). */
export const joinPlace = (locationId: string, binId: string): string => binId || locationId;

/** `Warehouse A / B2`: the place's name path from its root (A19's identity line includes the bin). Falls back to the one name. */
export function placePath(places: readonly PlaceNode[], id: string | null | undefined, fallbackName?: string | null): string | null {
  if (!id) return fallbackName ?? null;
  const byId = new Map(places.map((p) => [p.id, p]));
  const names: string[] = [];
  let cur = byId.get(id);
  for (let i = 0; i < MAX_DEPTH && cur; i++) {
    names.unshift(cur.name);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return names.length > 0 ? names.join(" / ") : (fallbackName ?? null);
}
