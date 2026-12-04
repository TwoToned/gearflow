/**
 * The Assets list's shelf line, DERIVED from `locationId` alone (never stored): a unit stored in a
 * place that sits inside another prints the enclosing place as its Location and its own place
 * (`Shelf B3`) as the shelf. Null when the place has no parent (or the id is unknown).
 */
export function placeParentName(
  locationId: string | null | undefined,
  locationMap: Map<string, { parentId?: string; name: string }>,
): string | null {
  const parentId = locationId ? locationMap.get(locationId)?.parentId : undefined;
  return parentId ? (locationMap.get(parentId)?.name ?? null) : null;
}
