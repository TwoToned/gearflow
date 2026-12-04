import { ConvexError } from "convex/values";

/**
 * Fail-closed bounded read for a WRITE (or a read that must see a whole child set): `take(limit + 1)`, and if more than
 * `limit` rows exist, refuse with a coded `ConvexError` instead of silently working on a truncated set. A write that
 * must touch every child (retime every crew call, undo every kit member) can never be allowed to skip some.
 * Pick `limit` from a real bound of the set (see each caller's constant), name it, and test the refusal.
 */
export const TOO_MANY_ROWS = "TOO_MANY_ROWS";

export async function readAllOrRefuse<T>(
  query: { take(n: number): Promise<T[]> },
  limit: number,
  what: string,
): Promise<T[]> {
  const rows = await query.take(limit + 1);
  if (rows.length > limit) {
    throw new ConvexError({ code: TOO_MANY_ROWS, message: `${what} has more than ${limit} rows, which this action will not process in one go.` });
  }
  return rows;
}

/** Real bounds of the child sets the writes read in full. */
export const MAX_KIT_MEMBER_ROWS = 500; // a kit's serialised + bulk member rows (a kit is one case's contents)
export const MAX_LINE_CHILDREN = 200; // accessory / kit children of one line
export const MAX_UNITS_PER_LINE = 2000; // prepped units of one line (a line's quantity)
export const MAX_ASSET_CLAIMS = 5000; // every job line that ever named one asset
export const MAX_CREW_CALLS_PER_JOB = 1000; // a job's crew calls across versions
export const MAX_SHIFTS_PER_CALL = 100; // shifts of one crew call
export const MAX_MODEL_ACCESSORIES = 200; // a model's bulk accessories
