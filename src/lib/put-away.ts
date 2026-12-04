/**
 * What a scanned tag means to `Scan to put away` (pure): only a serialised unit that is not a member of a kit or an
 * accessory can be put away on its own; anything else says why, in words. `found` is `scanLookup.resolve`'s answer.
 */
export interface PutAwayLookup {
  url: string | null;
  label: string | null;
  guard?: { kind: "kit_member"; kitTag: string | null } | { kind: "accessory_child"; parentTag: string | null } | null;
}

export type PutAwayVerdict = { kind: "unit"; assetId: string; label: string } | { kind: "refuse"; message: string };

const UNIT_URL = /^\/assets\/registry\/([^/?#]+)$/;

export function putAwayTarget(found: PutAwayLookup, raw: string): PutAwayVerdict {
  if (!found.url) return { kind: "refuse", message: `No asset has the tag ${raw.trim()}` };
  const label = found.label ?? raw.trim();
  const m = UNIT_URL.exec(found.url);
  if (!m) return { kind: "refuse", message: `${label} is not a serialised unit: only tagged units are put away here` };
  if (found.guard?.kind === "kit_member") return { kind: "refuse", message: `${label} is in kit ${found.guard.kitTag ?? ""}: scan the kit instead`.replace("  ", " ") };
  if (found.guard?.kind === "accessory_child") return { kind: "refuse", message: `${label} is an accessory of ${found.guard.parentTag ?? "another unit"}: it moves with its parent` };
  return { kind: "unit", assetId: decodeURIComponent(m[1]), label };
}
