// @vitest-environment jsdom
//
// Home B, "Out, next, waiting on" (FEATUREDOCS/81) page smoke: the real page and
// sections over stubbed reads. Checks the header (date, one headline, ONE
// primary), Out now (count, the red late-returns row only while something is
// late, the gear line), Next (dated rows, the three-week tail, Schedule ›),
// Waiting on (Clients / Money / Crew, absent when idle, money absent below the
// job-cost line, the finance read never runs without invoice read), the quiet
// footer, and the phone's compact rows + sticky `+ New job`.
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";

const DAY = 86_400_000;

const m = vi.hoisted(() => ({
  isMobile: false,
  permissions: null as Record<string, string[]> | null,
  stats: undefined as Record<string, unknown> | undefined,
  jobsOut: 0,
  upcoming: [] as unknown[],
  hub: undefined as Record<string, unknown> | null | undefined,
  crewOffers: 0 as number | undefined,
  returns: { count: 9, truncated: false } as { count: number; truncated: boolean } | undefined,
  reads: [] as string[],
  setupDismissedAt: null as number | null,
}));

const ALL = ["read", "create", "update"];
const FULL = { project: ALL, asset: ALL, warehouse: ALL, invoice: ALL, crew: ALL, reports: ["view"] };

const STATS = {
  totalAssets: 160,
  assetRows: 148,
  checkedOutAssets: 52,
  activeProjects: 3,
  activeCrew: 6,
  pendingCrewOffers: 2,
  maintenanceDue: 0,
  modelsDueForService: 0,
  overdueReturns: 57,
  overdueReturnJobs: 4,
  overdueClosedJobs: 1,
  overdueTruncated: false,
  countersReady: true,
};

const HUB = {
  quotes: { sent: 1 },
  invoices: { overdue: 1 },
  approx: { quotes: false, invoices: false, words: {} },
  money: { quoted: 337.15, awaitingPayment: 0, invoicedThisMonth: 0, overdue: 1054 },
};

vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org1", name: "Two Toned" } }) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => m.isMobile }));
vi.mock("@/lib/use-permissions", () => ({ useCurrentRole: () => ({ permissions: m.permissions, isLoading: false }) }));
vi.mock("@/hooks/use-authed-query", () => ({
  useAuthedQuery: (q: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(q);
    m.reads.push(name);
    if (name === "financeHub:hubCounts") return m.hub;
    if (name === "dashboardActivity:recentReturns") return m.returns;
    return undefined;
  },
}));
vi.mock("@/hooks/use-native-dashboard", () => ({
  useNativeDashboardStats: (orgId?: string) => ({ data: orgId ? m.stats : undefined, isLoading: !m.stats }),
  useNativeFloorJobs: (orgId?: string) => (orgId ? { items: [], total: m.jobsOut, page: 1, pageSize: 1, totalPages: 1 } : undefined),
  useNativeUpcoming: (orgId?: string) => (orgId ? m.upcoming : undefined),
  useNativePendingCrewOffers: (orgId?: string) => (orgId ? m.crewOffers : undefined),
}));
// The setup panel's own reads: "Finish setup" has 1 of 4 done, "Get started" is complete.
vi.mock("@/hooks/use-organization", () => ({ useOrganization: () => ({ data: { settings: { currency: "AUD" } }, isLoading: false }) }));
vi.mock("@/hooks/use-locations", () => ({ useLocations: () => [] }));
vi.mock("@/hooks/use-org-members", () => ({ useOrgMembers: () => ({ data: [], isLoading: false }) }));
vi.mock("@/hooks/use-pending-invitations", () => ({ usePendingInvitations: () => ({ data: [], isLoading: false }) }));
vi.mock("@/hooks/use-setup-dismissal", () => ({
  useSetupDismissal: () => ({ dismissedAt: m.setupDismissedAt, dismiss: vi.fn(), undismiss: vi.fn() }),
}));
vi.mock("@/hooks/use-activation-dismissal", () => ({
  useActivationDismissal: () => ({ dismissedAt: null, dismiss: vi.fn(), undismiss: vi.fn() }),
}));
vi.mock("@/hooks/use-activation-milestones", () => ({
  useActivationMilestones: () => ({
    firstModelId: "m1", firstModelName: "Aura", hasModel: true, hasAssetOnFirstModel: true,
    firstProjectId: "p1", firstProjectName: "Gala", hasProject: true, hasModelLineItemOnFirstProject: true,
  }),
  useActivationMilestoneAnalytics: () => undefined,
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import DashboardPage from "../page";

const section = (name: string) => screen.getByRole("region", { name });
const hrefOf = (el: HTMLElement | null) => el?.closest("a")?.getAttribute("href");

beforeEach(() => {
  m.isMobile = false;
  m.permissions = FULL;
  m.stats = STATS;
  m.jobsOut = 0;
  m.upcoming = [
    { id: "p1", name: "Brag NYE Console Hire", projectNumber: "2360", status: "QUOTED", rentalStartDate: Date.now() + 20 * DAY - 3_600_000, rentalEndDate: Date.now() + 21 * DAY },
    { id: "p2", name: "Too far out", projectNumber: "2361", status: "CONFIRMED", rentalStartDate: Date.now() + 40 * DAY, rentalEndDate: Date.now() + 41 * DAY },
  ];
  m.hub = HUB;
  m.crewOffers = 2;
  m.returns = { count: 9, truncated: false };
  m.reads = [];
  m.setupDismissedAt = null;
});

describe("Home B (smoke)", () => {
  it("the header: the date, ONE headline naming the floor, and + New job as the only primary", () => {
    render(<DashboardPage />);
    expect(screen.getByRole("heading", { level: 1, name: "A quiet floor, 57 items late back" })).toBeDefined();
    expect(screen.getByRole("link", { name: /New job/ }).getAttribute("href")).toBe("/projects/new");
    // The widget board is gone: no Customise, no page ⋯.
    expect(screen.queryByRole("button", { name: /Home actions|Customise/ })).toBeNull();
  });

  it("the sections read in order: Out now, Next, Waiting on, then the footer", () => {
    const text = render(<DashboardPage />).container.textContent ?? "";
    const at = (s: string) => text.indexOf(s);
    expect(at("Out now")).toBeGreaterThan(-1);
    expect(at("Out now")).toBeLessThan(at("Next"));
    expect(at("Next")).toBeLessThan(at("Waiting on"));
    expect(at("Waiting on")).toBeLessThan(at("6 crew booked"));
  });

  it("Out now: the jobs out, the red late-returns row with its reason and Chase returns ›, and the gear line", () => {
    render(<DashboardPage />);
    const out = section("Out now");
    expect(within(out).getByText("0 jobs")).toBeDefined();
    expect(within(out).getByText("Nothing is on a live job today")).toBeDefined();
    expect(within(out).getByText("57 items late back").className).toContain("text-t-out");
    expect(within(out).getByText("Their jobs have ended · 1 closed job still has gear out")).toBeDefined();
    expect(within(out).getByRole("link", { name: "Chase returns ›" }).getAttribute("href")).toBe("/projects?overdue=1");
    expect(out.textContent).toContain("52 of 148 gear items are out of the building");
  });

  it("Out now: with nothing late the late row is absent, and live jobs link to Jobs · Out", () => {
    m.stats = { ...STATS, overdueReturns: 0, overdueReturnJobs: 0, overdueClosedJobs: 0 };
    m.jobsOut = 3;
    render(<DashboardPage />);
    expect(screen.getByRole("heading", { level: 1, name: "3 jobs out" })).toBeDefined();
    const out = section("Out now");
    expect(within(out).queryByText(/late back/)).toBeNull();
    expect(within(out).queryByRole("link", { name: "Chase returns ›" })).toBeNull();
    expect(hrefOf(within(out).getByText("3 jobs"))).toBe("/projects?seg=out");
    expect(within(out).getByText("On live jobs today")).toBeDefined();
  });

  it("Next: the jobs going out in the coming three weeks as dated rows, then the tail and Schedule ›", () => {
    render(<DashboardPage />);
    const next = section("Next");
    expect(hrefOf(within(next).getByText("Brag NYE Console Hire"))).toBe("/projects/p1");
    expect(next.textContent).toMatch(/ · Quoted/);
    // Past the three weeks: not listed, and not counted as "else".
    expect(within(next).queryByText("Too far out")).toBeNull();
    expect(within(next).getByText("Nothing else in the next 3 weeks.")).toBeDefined();
    expect(within(next).getByRole("link", { name: "Schedule ›" }).getAttribute("href")).toBe("/availability");
  });

  it("Next: nothing in the window says so", () => {
    m.upcoming = [];
    render(<DashboardPage />);
    expect(within(section("Next")).getByText("Nothing goes out in the next 3 weeks.")).toBeDefined();
  });

  it("Waiting on: Clients, Money and Crew, each its count plus one fact, each opening its own list", () => {
    render(<DashboardPage />);
    const w = section("Waiting on");
    const clients = within(w).getByText("1 quote with a client").closest("a")!;
    expect(clients.getAttribute("href")).toBe("/finance?tab=quotes&seg=sent");
    // The hub's own money words (`moneyWords`): whole dollars.
    expect(clients.textContent).toMatch(/\$337 quoted/);
    const money = within(w).getByText("1 invoice overdue").closest("a")!;
    expect(money.getAttribute("href")).toBe("/finance?tab=invoices&seg=overdue");
    expect(money.textContent).toMatch(/\$1,054(\.00)? still owed/);
    expect(hrefOf(within(w).getByText("2 offers with no answer"))).toBe("/crew");
  });

  it("Waiting on: below the job-cost line the money facts are ABSENT (never $0); the rows stay", () => {
    m.hub = { ...HUB, money: undefined };
    render(<DashboardPage />);
    const w = section("Waiting on");
    expect(within(w).getByText("1 quote with a client")).toBeDefined();
    expect(w.textContent).not.toMatch(/quoted|still owed|\$/);
  });

  it("Waiting on: a role without invoice read never runs the finance read and has no Clients / Money rows", () => {
    m.permissions = { ...FULL, invoice: [] };
    render(<DashboardPage />);
    expect(m.reads).not.toContain("financeHub:hubCounts");
    const w = section("Waiting on");
    expect(within(w).queryByText(/quote/)).toBeNull();
    expect(within(w).queryByText(/invoice/)).toBeNull();
    expect(within(w).getByText("2 offers with no answer")).toBeDefined();
  });

  it("Waiting on: a row with nothing waiting is absent; with nothing at all it says so", () => {
    m.hub = { ...HUB, quotes: { sent: 0 }, invoices: { overdue: 0 } };
    m.crewOffers = 0;
    render(<DashboardPage />);
    const w = section("Waiting on");
    expect(within(w).queryByText(/quote|invoice|offer/)).toBeNull();
    expect(within(w).getByText("Nothing is waiting on anyone.")).toBeDefined();
  });

  it("the footer: Finish setup · n of m › unfolds the setup rows; crew booked; returns › opens Activity", async () => {
    const user = userEvent.setup();
    render(<DashboardPage />);
    const footer = screen.getByRole("contentinfo");
    expect(within(footer).getByText("6 crew booked")).toBeDefined();
    expect(within(footer).getByRole("link", { name: "9 returns in the last 3 days ›" }).getAttribute("href")).toBe("/activity");
    expect(within(footer).queryByText("Add your logo")).toBeNull();
    await user.click(within(footer).getByRole("button", { name: "Finish setup · 1 of 4 ›" }));
    expect(within(footer).getByText("Add your logo")).toBeDefined();
  });

  it("the footer: finished setup and no recent returns leave only what has something to say", () => {
    m.setupDismissedAt = Date.now();
    m.returns = { count: 0, truncated: false };
    render(<DashboardPage />);
    const footer = screen.getByRole("contentinfo");
    expect(footer.textContent).toBe("6 crew booked");
  });

  it("a role that can't read jobs has no Out now or Next, and a plain headline", () => {
    m.permissions = { ...FULL, project: [] };
    render(<DashboardPage />);
    expect(screen.queryByRole("region", { name: "Out now" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Next" })).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Home" })).toBeDefined();
    expect(m.reads).not.toContain("dashboardActivity:recentReturns");
  });

  it("phone: the same blocks in the same order as compact rows (the count leading its words, ›) and a sticky + New job", () => {
    m.isMobile = true;
    render(<DashboardPage />);
    const out = section("Out now");
    const late = within(out).getByText("items late back").closest("a")!;
    expect(late.getAttribute("href")).toBe("/projects?overdue=1");
    expect(late.textContent).toMatch(/^57 items late back/);
    // The count sits in the noun's own line box, never in a gutter column of its own beside a stacked label.
    const nounLine = within(out).getByText("items late back");
    expect(within(nounLine).getByText("57")).toBeTruthy();
    const w = section("Waiting on");
    expect(within(w).getByText("quote with a client").closest("a")?.getAttribute("href")).toBe("/finance?tab=quotes&seg=sent");
    // One + New job (the sticky bar), not a second in the header.
    expect(screen.getAllByRole("link", { name: /New job/ })).toHaveLength(1);
  });
});
