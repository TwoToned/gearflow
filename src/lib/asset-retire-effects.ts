/**
 * What Retire does to THIS unit, in words (A14). The Retire dialog prints these as bullets:
 * each job that holds the unit (it will show short by 1 there, because availability follows
 * the unit's status), then what is kept. Only what the write really does is claimed: it does
 * not cancel scheduled services or detach accessories (`archiveNative`), so it says neither.
 * Pure, so the wording is tested without a dialog.
 */
export interface RetireBooking {
  projectId: string;
  projectNumber: string;
  projectName: string;
  /** ISO date strings from `availability.assetBookings`. */
  rentalStartDate: string;
  rentalEndDate: string;
}

export interface RetireEffects {
  /** One entry per distinct job (a unit can hold more than one line on a job), soonest first, capped at `limit`. */
  jobs: { projectId: string; label: string; dates: string }[];
  /** Jobs beyond the cap. */
  moreJobs: number;
  /** The bullets after the job list. */
  kept: string[];
}

/** `formatDay` is the org's own day-and-month formatter (`useFormatters().formatDateDayMonth`): dates are never hand-formatted here. */
export function retireEffects(bookings: readonly RetireBooking[] | undefined, opts: { limit?: number; formatDay: (d: Date) => string }): RetireEffects {
  const limit = opts.limit ?? 5;
  const dayText = (iso: string) => opts.formatDay(new Date(iso));
  const seen = new Set<string>();
  const distinct: RetireBooking[] = [];
  for (const b of [...(bookings ?? [])].sort((a, b) => a.rentalStartDate.localeCompare(b.rentalStartDate))) {
    if (seen.has(b.projectId)) continue;
    seen.add(b.projectId);
    distinct.push(b);
  }
  return {
    jobs: distinct.slice(0, limit).map((b) => ({
      projectId: b.projectId,
      label: `${b.projectNumber} ${b.projectName}`.trim(),
      dates: `${dayText(b.rentalStartDate)} to ${dayText(b.rentalEndDate)}`,
    })),
    moreJobs: Math.max(0, distinct.length - limit),
    kept: [
      "Its test & tag schedule is retired",
      "Its history, checks and test & tag records are kept",
      "You can reinstate it from the Retired segment",
    ],
  };
}
