import type { Resource } from "@/lib/permissions";
import { reachesResource } from "@/lib/permission-reach";

/**
 * Where every Home number goes (UX Phase 11 D85/D86, Home B 2026-12). ONE table:
 * every Home row and quiet link reads its href and tooltip from here, so a number
 * always names the list it opens and `dashboard-links.test.ts` can prove every
 * href survives the target list's own URL parser (a link the list silently
 * ignores is the bug this replaced: three of four tiles used to open a bare
 * `/projects`).
 *
 * `resource` is the read a viewer needs to open the target. A link whose target
 * the role can't open is absent (its words stay, unlinked), never a dead link.
 */
export interface DashboardLink {
  href: string;
  /** Names the target list, shown as the link's tooltip. */
  tip: string;
  resource?: Resource;
}

const JOBS = "/projects";

export const DASHBOARD_LINKS = {
  // ── Out now ──
  jobsOut: { href: `${JOBS}?seg=out`, tip: "Jobs · Out", resource: "project" },
  overdueReturns: { href: `${JOBS}?overdue=1`, tip: "Jobs · Returns: Overdue", resource: "project" },
  // ── Next ── the Schedule holds every job the section lists (and the ones past it).
  schedule: { href: "/availability", tip: "Schedule", resource: "project" },
  // ── Waiting on ── each opens exactly the Finance hub segment its count is (`financeHub.hubCounts`).
  quotesSent: { href: "/finance?tab=quotes&seg=sent", tip: "Finance · Quotes: Sent", resource: "invoice" },
  invoicesOverdue: { href: "/finance?tab=invoices&seg=overdue", tip: "Finance · Invoices: Overdue", resource: "invoice" },
  crewOffers: { href: "/crew", tip: "Crew", resource: "crew" },
  // ── Footer ── Activity labels a CHECK_IN row "Return", newest first.
  activity: { href: "/activity", tip: "Activity", resource: "reports" },
} as const satisfies Record<string, DashboardLink>;

/** Permission map as `useCurrentRole()` returns it (`null` while loading). */
type PermissionsLike = Partial<Record<Resource, readonly string[]>> | null | undefined;

/**
 * Can this viewer open the link's target? The SAME rule the shell uses to show a
 * page (`canSee` in `src/lib/nav.ts`): ANY action on the resource opens it. Not
 * literally `read`: `reports` grants `view`, so a read-only test left Activity's
 * `View all ›` dead for every role. Unknown permissions (still loading) = no.
 */
export function canOpenLink(link: DashboardLink, permissions: PermissionsLike): boolean {
  return !link.resource || reachesResource(permissions, link.resource);
}
