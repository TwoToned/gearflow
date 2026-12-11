/**
 * Job status groups that are read on BOTH sides of the Convex boundary. Pure
 * (no Convex imports), so a browser module can import it without pulling server
 * code into the bundle — `lib/projectSegments.ts` can't be that module, it
 * imports a query module for the derived "needs you" set.
 */

/** Booked: agreed and held, not yet out. The Jobs `booked` segment (`lib/projectSegments.ts`). */
export const BOOKED_STATUSES = ["AWAITING_PAYMENT", "CONFIRMED", "PREPPING"] as const;

/**
 * What Home's Next lists (`dashboardLists.upcoming`): quoted plus booked,
 * starting from now (FEATUREDOCS/81). Its `Schedule ›` opens the Schedule,
 * which shows these jobs on their dates.
 */
export const HOME_UPCOMING_STATUSES = ["QUOTED", ...BOOKED_STATUSES] as const;

/**
 * `dashboardLists.upcoming` reads up to this many, plus ONE more, so Home's Next
 * knows whether its three-week tail is exact or a floor (`n+ more`).
 */
export const HOME_UPCOMING_LIMIT = 8;
