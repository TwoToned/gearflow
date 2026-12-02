/**
 * What a location count compares against (pure; `convex/locationCount.ts` reads, this decides). A unit is EXPECTED ON THE
 * SHELF only while it is physically at its home: available, or reserved for a job (it stays on the shelf until packed). Out on a
 * job, in maintenance (the maintenance record owns where it is), lost, sold or retired it is not expected: counting it
 * `missing` would be a false alarm, and a `LOST` one already has its report.
 */
const ON_SHELF = new Set(["AVAILABLE", "RESERVED"]);

/** An absent status reads as available (legacy rows). */
export const expectedOnShelf = (status: string | undefined | null): boolean => ON_SHELF.has(status ?? "AVAILABLE");

/** `Warehouse A / B2` from a child-first chain of places (the unit's own place first). */
export function placeTrail(chainChildFirst: readonly { name: string }[]): string | null {
  return chainChildFirst.length === 0 ? null : [...chainChildFirst].reverse().map((p) => p.name).join(" / ");
}
