/**
 * The kit sheet's Contents picker (spec §9l, forms prototype `contents` field): search an asset or bulk stock, Enter adds
 * the top result, bulk gets a quantity. Pure helpers over what `kits.availableAssets` / `availableBulkAssets` return, so
 * the picker, its tests and the write payload share one shape.
 */
export interface ContentCandidate {
  kind: "asset" | "bulk";
  /** The asset's or bulk asset's id. */
  id: string;
  tag: string;
  /** The model's name (what the thing IS), or the tag when it has none. */
  label: string;
  /** Bulk only: units on the shelf. */
  available?: number;
}

export interface ContentItem extends ContentCandidate {
  /** Always 1 for an asset; the chosen count for bulk stock. */
  quantity: number;
}

/** How many results the picker lists. */
export const CONTENT_RESULTS = 8;

/** The top matches for a query among candidates not already added: tag or model name contains every typed word. Blank = none (search-first). */
export function searchContents(candidates: readonly ContentCandidate[], taken: readonly ContentItem[], query: string, limit = CONTENT_RESULTS): ContentCandidate[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const used = new Set(taken.map((t) => `${t.kind}:${t.id}`));
  const hits = candidates.filter((c) => !used.has(`${c.kind}:${c.id}`) && words.every((w) => `${c.tag} ${c.label}`.toLowerCase().includes(w)));
  // An exact tag first (a scanned label), then tag order.
  const q = query.trim().toLowerCase();
  return hits.sort((a, b) => Number(b.tag.toLowerCase() === q) - Number(a.tag.toLowerCase() === q) || a.tag.localeCompare(b.tag)).slice(0, limit);
}

/** Adds a candidate (bulk starts at 1). Adding one already there changes nothing. */
export function addContent(items: readonly ContentItem[], c: ContentCandidate): ContentItem[] {
  if (items.some((i) => i.kind === c.kind && i.id === c.id)) return [...items];
  return [...items, { ...c, quantity: 1 }];
}

/** A bulk quantity is a whole number from 1 up to what is on the shelf; an asset is always 1. */
export function setContentQuantity(items: readonly ContentItem[], kind: ContentItem["kind"], id: string, quantity: number): ContentItem[] {
  return items.map((i) => {
    if (i.kind !== kind || i.id !== id || i.kind === "asset") return i;
    const whole = Number.isFinite(quantity) ? Math.floor(quantity) : 1;
    return { ...i, quantity: Math.min(Math.max(1, whole), i.available ?? Number.MAX_SAFE_INTEGER) };
  });
}

export const removeContent = (items: readonly ContentItem[], kind: ContentItem["kind"], id: string): ContentItem[] => items.filter((i) => !(i.kind === kind && i.id === id));

/** What `kitWrites.createWithContentsNative` takes. */
export function contentsPayload(items: readonly ContentItem[]) {
  return {
    serialized: items.filter((i) => i.kind === "asset").map((i) => ({ assetId: i.id })),
    bulk: items.filter((i) => i.kind === "bulk").map((i) => ({ bulkAssetId: i.id, quantity: i.quantity })),
  };
}

/** The sheet's toast: `Created K-1 with 3 items`. */
export const contentsWords = (n: number): string => (n === 0 ? "" : ` with ${n} item${n === 1 ? "" : "s"}`);
