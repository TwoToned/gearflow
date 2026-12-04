import type { ReadinessCheck } from "@/lib/project-readiness-checks";

/**
 * The job page's icon rail (prototype `renderRail()`): which panels it offers
 * and when its Readiness icon carries the red dot. Pure, so the words and the
 * rule are unit-tested without React or Convex.
 */
const RAIL_PANELS = ["readiness", "schedule", "location", "team", "activity"] as const;
export type RailPanel = (typeof RAIL_PANELS)[number];

export const RAIL_LABELS: Record<RailPanel, string> = {
  readiness: "Readiness",
  schedule: "Schedule",
  location: "Location",
  team: "Team",
  activity: "Activity",
};

/** A template has no readiness, schedule or activity: only its facts (Location, Team). */
export function railPanelsFor(isTemplate: boolean): RailPanel[] {
  return RAIL_PANELS.filter((p) => !isTemplate || p === "location" || p === "team");
}

/**
 * The red dot: some check FAILED (blocking or warning). `unknown` is "not
 * checked", never a failure and never an all-clear, so it neither lights the
 * dot nor counts as clear; an unanswered read (`null`) shows no dot either.
 */
export function readinessDot(checks: ReadinessCheck[] | null): boolean {
  return !!checks?.some((c) => c.severity === "blocking" || c.severity === "warning");
}
