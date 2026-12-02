/**
 * Who owns a unit, as words (A10). `ownerUserId` is an org member, `ownerName` is free text
 * (the prototype's `Sub-hire (Chameleon)`); neither means `Owned`, the org's own. A member
 * wins over the text. ONE function: the asset page, its rail and the Assets list's Owner
 * column all print this, so they cannot disagree.
 */
export const OWNED_LABEL = "Owned";

export function ownerText(
  asset: { ownerUserId?: string | null; ownerName?: string | null },
  nameOf: ReadonlyMap<string, string>,
): string {
  if (asset.ownerUserId) return nameOf.get(asset.ownerUserId) ?? "A team member";
  return asset.ownerName?.trim() || OWNED_LABEL;
}
