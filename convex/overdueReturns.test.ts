// @vitest-environment node
//
// Overdue returns: the ONE definition (convex/lib/overdueReturns.ts, UX Phase 11
// D85/D86) read by Home's tile (dashboardStats.bundle), the Jobs list's
// `overdue=1` filter (projects.listPage) and the Jobs "Needs you" set. Pins that
// the three agree, that the tile counts jobs with lines as its sub-line, the
// bounds, and that another org's overdue job never counts.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { OVERDUE_PROBE_CAP, isOverdueCandidate, overdueReturnsFromRows, returnDueAt } from "./lib/overdueReturns";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;

const ORG = "org_1";
const OTHER = "org_2";
const USER = "user_1";
const asUser = { subject: USER, orgId: ORG };
const NOW = Date.UTC(2026, 10, 21);
const DAY = 24 * 60 * 60 * 1000;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterAll(() => vi.useRealTimers());

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}

type Line = { status: string };

async function job(
  t: T,
  id: string,
  status: string,
  extra: Record<string, unknown>,
  lines: Line[] = [],
  org = ORG,
) {
  await t.run(async (ctx) => {
    await ctx.db.insert("projects", {
      id,
      organizationId: org,
      projectNumber: `P-${id}`,
      name: `Job ${id}`,
      status: status as never,
      isTemplate: false,
      liveVersionId: `v-${id}`,
      ...extra,
    });
    for (const [i, l] of lines.entries()) {
      await ctx.db.insert("projectLineItems", {
        id: `${id}-l${i}`,
        organizationId: org,
        projectId: id,
        status: l.status as never,
        quantity: 1,
        versionId: `v-${id}`,
        lineageId: `${id}-l${i}`,
      });
    }
  });
}

const OUT: Line = { status: "CHECKED_OUT" };
const BACK: Line = { status: "RETURNED" };

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "owner" });
  });
  // Overdue: Out past its end with gear out (2 lines out, 1 back).
  await job(t, "late", "CHECKED_OUT", { rentalEndDate: NOW - 2 * DAY }, [OUT, OUT, BACK]);
  // Overdue: part-deployed PREPPING job past its end (status never reached Out).
  await job(t, "partial", "PREPPING", { rentalEndDate: NOW - DAY }, [OUT, { status: "CONFIRMED" }]);
  // Overdue via the projectEndDate fallback (no rental window).
  await job(t, "projend", "ON_SITE", { projectEndDate: NOW - DAY }, [OUT]);
  // NOT overdue: Out past its end but every line is back.
  await job(t, "allback", "CHECKED_OUT", { rentalEndDate: NOW - 3 * DAY }, [BACK, BACK]);
  // NOT overdue: gear out but the end is still ahead.
  await job(t, "ontime", "CHECKED_OUT", { rentalEndDate: NOW + 2 * DAY }, [OUT]);
  // Overdue whatever the status says (one gear rule): a Completed job and a Cancelled one with gear out.
  await job(t, "closed", "COMPLETED", { rentalEndDate: NOW - 9 * DAY }, [OUT]);
  await job(t, "cancelled", "CANCELLED", { rentalEndDate: NOW - 4 * DAY }, [OUT, BACK]);
  // NOT overdue: a Completed job with everything back.
  await job(t, "doneback", "COMPLETED", { rentalEndDate: NOW - 9 * DAY }, [BACK]);
  // NOT overdue: template, no end date, no live version.
  await job(t, "tmpl", "CHECKED_OUT", { rentalEndDate: NOW - 9 * DAY, isTemplate: true }, [OUT]);
  await job(t, "nodate", "CHECKED_OUT", {}, [OUT]);
  await job(t, "noversion", "CHECKED_OUT", { rentalEndDate: NOW - 9 * DAY, liveVersionId: undefined });
  // Another org's overdue job must never count.
  await job(t, "foreign", "CHECKED_OUT", { rentalEndDate: NOW - 5 * DAY }, [OUT, OUT], OTHER);
}

const OVERDUE = ["cancelled", "closed", "late", "partial", "projend"];

describe("pure rules", () => {
  test("due date falls back to the project end", () => {
    expect(returnDueAt({ rentalEndDate: 5, projectEndDate: 9 })).toBe(5);
    expect(returnDueAt({ projectEndDate: 9 })).toBe(9);
    expect(returnDueAt({})).toBeUndefined();
  });

  test("a candidate is dated in the past, not a template, with a live version, whatever its status", () => {
    const p = { status: "PREPPING", rentalEndDate: NOW - 1, liveVersionId: "v" } as const;
    expect(isOverdueCandidate(p, NOW)).toBe(true);
    const completed = { ...p, status: "COMPLETED" };
    expect(isOverdueCandidate(completed, NOW)).toBe(true);
    expect(isOverdueCandidate({ ...p, isTemplate: true }, NOW)).toBe(false);
    expect(isOverdueCandidate({ ...p, rentalEndDate: NOW + 1 }, NOW)).toBe(false);
    expect(isOverdueCandidate({ ...p, liveVersionId: undefined }, NOW)).toBe(false);
  });
});

describe("one definition, three readers", () => {
  test("Home's tile counts jobs; lines are the sub-line", async () => {
    const t = makeT();
    await seed(t);
    const s = await t.withIdentity(asUser).query(api.dashboardStats.bundle, { orgId: ORG, now: NOW });
    expect(s.overdueReturnJobs).toBe(5);
    expect(s.overdueReturns).toBe(6); // late 2 + partial 1 + projend 1 + closed 1 + cancelled 1
    expect(s.overdueClosedJobs).toBe(2); // closed (Completed) + cancelled
    expect(s.overdueTruncated).toBe(false);
  });

  test("the Jobs overdue filter lists exactly the tile's jobs", async () => {
    const t = makeT();
    await seed(t);
    const page = await t.withIdentity(asUser).query(api.projects.listPage, { orgId: ORG, now: NOW, overdue: true });
    expect(page.items.map((p) => p.id).sort()).toEqual(OVERDUE);
    expect(page.total).toBe(5);
  });

  test("Needs you carries the same overdue jobs", async () => {
    const t = makeT();
    await seed(t);
    const ids = await t.withIdentity(asUser).query(api.projects.needsYouIds, { orgId: ORG, now: NOW });
    for (const id of OVERDUE) expect(ids).toContain(id);
    expect(ids).not.toContain("allback");
    expect(ids).not.toContain("doneback");
    expect(ids).not.toContain("ontime");
    expect(ids).not.toContain("foreign");
  });

  test("a caller from another org is rejected", async () => {
    const t = makeT();
    await seed(t);
    const other = { subject: "user_x", orgId: OTHER };
    await expect(t.withIdentity(other).query(api.dashboardStats.bundle, { orgId: ORG, now: NOW })).rejects.toThrow();
    await expect(t.withIdentity(other).query(api.projects.listPage, { orgId: ORG, now: NOW, overdue: true })).rejects.toThrow();
  });
});

describe("closing a job: gear still out", () => {
  test("counts the live version's out lines; another org's job is not found", async () => {
    const t = makeT();
    await seed(t);
    const q = t.withIdentity(asUser);
    expect(await q.query(api.projectReadiness.gearStillOut, { orgId: ORG, projectId: "late" })).toEqual({ lines: 2, truncated: false });
    expect(await q.query(api.projectReadiness.gearStillOut, { orgId: ORG, projectId: "allback" })).toEqual({ lines: 0, truncated: false });
    expect(await q.query(api.projectReadiness.gearStillOut, { orgId: ORG, projectId: "noversion" })).toEqual({ lines: 0, truncated: false });
    await expect(q.query(api.projectReadiness.gearStillOut, { orgId: ORG, projectId: "foreign" })).rejects.toThrow();
  });

  test("the job's readiness carries gear still out only once it claims the gear is back", async () => {
    const t = makeT();
    await seed(t);
    const q = t.withIdentity(asUser);
    const read = (projectId: string) => q.query(api.projectReadiness.forProject, { orgId: ORG, projectId, now: NOW });
    expect((await read("closed")).gearOut).toEqual({ lines: 1, truncated: false }); // Completed, one line out
    expect((await read("late")).gearOut).toBeNull(); // Out: gear being out is the point
  });
});

describe("bounds", () => {
  test("past the probe cap the count is a lower bound and says so; the oldest drop first", async () => {
    const t = makeT();
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "owner" });
    });
    // OVERDUE_PROBE_CAP jobs with gear out, each ended more recently than `oldest`.
    for (let i = 0; i < OVERDUE_PROBE_CAP; i++) await job(t, `c${i}`, "CHECKED_OUT", { rentalEndDate: NOW - DAY - i }, [OUT]);
    await job(t, "oldest", "CHECKED_OUT", { rentalEndDate: NOW - 400 * DAY }, [OUT]);
    const s = await t.withIdentity(asUser).query(api.dashboardStats.bundle, { orgId: ORG, now: NOW });
    expect(s.overdueTruncated).toBe(true);
    expect(s.overdueReturnJobs).toBe(OVERDUE_PROBE_CAP);
  });

  test("the More sheet's Returns count is the same job count", async () => {
    const t = makeT();
    await seed(t);
    const r = await t.withIdentity(asUser).query(api.navCounts.get, { orgId: ORG, source: "returnsOverdue", now: NOW });
    expect(r).toMatchObject({ value: 5, truncated: false });
  });
});

describe("overdue returns — read budget", () => {
  /** A fake ctx that records each line probe's take(n) and hands back that many out lines. */
  function probeCtx() {
    const takes: number[] = [];
    const ctx = {
      db: {
        query: () => ({ withIndex: () => ({ take: async (n: number) => (takes.push(n), Array.from({ length: Math.min(n, 3) }, () => ({}))) }) }),
      },
    } as unknown as Parameters<typeof overdueReturnsFromRows>[0];
    return { ctx, takes };
  }
  const rows = ["a", "b"].map((id) => ({
    id, isTemplate: false, status: "CHECKED_OUT", rentalEndDate: NOW - DAY, liveVersionId: `v-${id}`,
  })) as unknown as Parameters<typeof overdueReturnsFromRows>[1];

  test("presence only (Jobs filter, Needs you, More sheet): ONE line per job", async () => {
    const { ctx, takes } = probeCtx();
    const r = await overdueReturnsFromRows(ctx, rows, NOW);
    expect(takes).toEqual([1, 1]);
    expect([...r.projectIds].sort()).toEqual(["a", "b"]);
  });

  test("the Home tile counts the lines (its sub-line), capped", async () => {
    const { ctx, takes } = probeCtx();
    const r = await overdueReturnsFromRows(ctx, rows, NOW, { countLines: true });
    expect(takes).toEqual([1001, 1001]);
    expect(r.lineCount).toBe(6);
  });
});
