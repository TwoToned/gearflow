"use client";

import { api } from "../../../convex/_generated/api";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useStableNow } from "@/hooks/use-stable-now";
import {
  useNativeDashboardStats,
  useNativeFloorJobs,
  useNativePendingCrewOffers,
  useNativeUpcoming,
} from "@/hooks/use-native-dashboard";
import { useFormatters } from "@/components/providers/format-provider";
import { useCurrentRole } from "@/lib/use-permissions";
import { canReadResource } from "@/lib/permission-reach";
import { canOpenLink, type DashboardLink } from "@/lib/dashboard-links";
import { moneyWords, type HubMoney } from "@/lib/list-views/finance";
import { RETURNS_WINDOW_DAYS, waitingOnRows, type WaitingRow } from "@/lib/home-words";
import type { Resource } from "@/lib/permissions";

const DAY_MS = 86_400_000;

export interface HomeUpcomingJob {
  id: string;
  name: string;
  projectNumber: string;
  status: string;
  rentalStartDate?: string | number | null;
  rentalEndDate?: string | number | null;
}

interface HubCounts {
  quotes: { sent: number };
  invoices: { overdue: number };
  approx: { quotes: boolean; invoices: boolean; words: Partial<Record<keyof HubMoney, boolean>> };
  /** ABSENT below the job-cost line (`canSeeJobCost`): the rows then carry no money fact. */
  money?: HubMoney;
}

type Permissions = ReturnType<typeof useCurrentRole>["permissions"];

/**
 * The org id for a read only when the role may READ every resource it feeds
 * (`canReadResource`); otherwise the read is skipped and what it feeds is absent.
 * `useAuthedQuery` does not catch errors, so hiding the words is not enough.
 */
function gated(orgId: string | undefined, permissions: Permissions, ...resources: Resource[]): string | undefined {
  return resources.every((r) => canReadResource(permissions, r)) ? orgId : undefined;
}

/** The Clients and Money inputs from the hub's counts; none while it is loading or refused. */
function hubInput(hub: HubCounts | null | undefined, config: ReturnType<typeof useFormatters>["config"]) {
  if (!hub) return {};
  // The hub's own money words, so Home and Finance print the same figure the same way.
  const words = moneyWords(hub.money, hub.approx.words, config);
  const amount = (key: keyof HubMoney) => words.find((w) => w.key === key)?.amount;
  return {
    quotesSent: hub.quotes.sent,
    quotesApprox: hub.approx.quotes,
    quotedAmount: amount("quoted"),
    invoicesOverdue: hub.invoices.overdue,
    invoicesApprox: hub.approx.invoices,
    overdueAmount: amount("overdue"),
  };
}

/** Waiting on's three rows, from the Finance hub's own counts and the crew-offer count. */
function useWaitingOn(orgId: string | undefined, permissions: Permissions, now: number): { rows: WaitingRow[]; loading: boolean } {
  const { config } = useFormatters();
  const financeOrg = gated(orgId, permissions, "invoice");
  // `null` = the server says this role can't read invoices: no Clients / Money rows, never a crash.
  const hub = useAuthedQuery(api.financeHub.hubCounts, financeOrg ? { orgId: financeOrg, now } : "skip") as HubCounts | null | undefined;
  const crewOrg = gated(orgId, permissions, "project", "crew");
  const crewOffers = useNativePendingCrewOffers(crewOrg);
  const canOpen = (link: DashboardLink) => canOpenLink(link, permissions);
  const rows = waitingOnRows({ ...hubInput(hub, config), crewOffers, canOpen });
  const loading = (!!financeOrg && hub === undefined) || (!!crewOrg && crewOffers === undefined);
  return { rows, loading };
}

/**
 * Every read Home B composes (FEATUREDOCS/81), each gated on the role's READ of
 * what it counts. No read here is new to Home except `recentReturns` (the
 * footer's returns line); the rest are the reads the old widgets used.
 */
export function useHomeData(orgId: string | undefined) {
  const { permissions, isLoading: roleLoading } = useCurrentRole();
  const now = useStableNow();
  const projectOrg = gated(orgId, permissions, "project");
  const stats = useNativeDashboardStats(projectOrg);
  const floor = useNativeFloorJobs(projectOrg) as { total: number } | undefined;
  const upcoming = useNativeUpcoming(projectOrg) as HomeUpcomingJob[] | undefined;
  const returns = useAuthedQuery(
    api.dashboardActivity.recentReturns,
    projectOrg ? { orgId: projectOrg, since: now - RETURNS_WINDOW_DAYS * DAY_MS } : "skip",
  );
  const waiting = useWaitingOn(orgId, permissions, now);
  return {
    now,
    permissions,
    roleLoading,
    /** False once the role is known and it can't read jobs: Out now and Next are then absent. */
    canReadJobs: !!projectOrg,
    stats: stats.data,
    jobsOut: floor?.total,
    upcoming,
    returns,
    waiting,
  };
}

export type HomeData = ReturnType<typeof useHomeData>;
