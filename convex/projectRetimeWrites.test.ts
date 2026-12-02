// @vitest-environment node
//
// Edit dates › `Move the services and crew calls with the window`: ONE write shifts the live
// version's services and every crew call (and its shifts) by the same whole-day offset, with an
// exact ids-only Undo (author, window, once, changed since) and no crew mail.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;

const ORG = "org_1";
const OTHER = "org_2";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const DAY = 86_400_000;
const D0 = 1_731_000_000_000;
const actor = { userId: USER, userName: "Alice" };
const asUser = { subject: USER, orgId: ORG, role: "manager" };
const W = api.projectRetimeWrites;

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "manager", createdAt: 1 });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "u2", role: "viewer", createdAt: 2 });
    await ctx.db.insert("users", { id: USER, name: "Alice", email: "a@x.co" });
    await ctx.db.insert("projects", { id: "P1", organizationId: ORG, projectNumber: "P1", name: "Hilton", status: "CONFIRMED", isTemplate: false, liveVersionId: "v1", createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("projects", { id: "PX", organizationId: OTHER, projectNumber: "PX", name: "Theirs", status: "CONFIRMED", isTemplate: false, liveVersionId: "vx", createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("projectServices", { id: "s1", organizationId: ORG, projectId: "P1", versionId: "v1", type: "DELIVERY", title: "Truck", date: D0, endDate: D0 + DAY } as never);
    await ctx.db.insert("projectServices", { id: "s2", organizationId: ORG, projectId: "P1", versionId: "v1", type: "MISC", title: "Undated" } as never);
    await ctx.db.insert("projectServices", { id: "s3", organizationId: ORG, projectId: "P1", versionId: "v0", type: "DELIVERY", title: "Old version", date: D0 } as never);
    await ctx.db.insert("crewAssignments", { id: "c1", organizationId: ORG, projectId: "P1", crewMemberId: "cm1", status: "ACCEPTED", startDate: D0, endDate: D0 + DAY } as never);
    await ctx.db.insert("crewShifts", { id: "sh1", assignmentId: "c1", date: D0 } as never);
    await ctx.db.insert("crewAssignments", { id: "cX", organizationId: OTHER, projectId: "PX", crewMemberId: "cm9", status: "PENDING", startDate: D0 } as never);
  });
}

const retime = (t: T, over: Record<string, unknown> = {}, identity: Record<string, unknown> = asUser) =>
  t.withIdentity(identity as never).mutation(W.retimeNative, { orgId: ORG, projectId: "P1", dayOffset: 3, now: NOW, actor, auditId: "a1", ...over } as never);
const undo = (t: T, over: Record<string, unknown> = {}) =>
  t.withIdentity(asUser).mutation(W.undoRetimeNative, { orgId: ORG, projectId: "P1", auditId: "a1", now: NOW, actor, ...over } as never);
const doc = (t: T, table: "projectServices" | "crewAssignments" | "crewShifts", id: string) =>
  t.run(async (ctx) => (await ctx.db.query(table).withIndex("by_cuid", (q) => q.eq("id", id)).first()) as unknown as Record<string, unknown> | null);

describe("retimeNative", () => {
  test("shifts the live services, the crew calls and their shifts by the same offset, leaving status alone", async () => {
    const t = makeT(); await seed(t);
    expect(await retime(t)).toEqual({ services: 1, calls: 1, shifts: 1 });
    expect(await doc(t, "projectServices", "s1")).toMatchObject({ date: D0 + 3 * DAY, endDate: D0 + 4 * DAY });
    expect((await doc(t, "projectServices", "s2"))?.date).toBeUndefined();
    expect((await doc(t, "projectServices", "s3"))?.date).toBe(D0); // another version's row stays put
    expect(await doc(t, "crewAssignments", "c1")).toMatchObject({ startDate: D0 + 3 * DAY, endDate: D0 + 4 * DAY, status: "ACCEPTED" });
    expect((await doc(t, "crewShifts", "sh1"))?.date).toBe(D0 + 3 * DAY);
    expect(await doc(t, "crewAssignments", "cX")).toMatchObject({ startDate: D0 }); // another org's call is untouched
  });

  test("a negative offset moves earlier", async () => {
    const t = makeT(); await seed(t);
    await retime(t, { dayOffset: -2 });
    expect((await doc(t, "projectServices", "s1"))?.date).toBe(D0 - 2 * DAY);
  });

  test("refuses a zero, fractional or absurd offset", async () => {
    const t = makeT(); await seed(t);
    for (const dayOffset of [0, 1.5, 4000]) await expect(retime(t, { dayOffset })).rejects.toThrow(/whole number of days/);
  });

  test("refuses another org's job and a caller who may not edit jobs", async () => {
    const t = makeT(); await seed(t);
    await expect(retime(t, { projectId: "PX" })).rejects.toThrow(/not found/i);
    await expect(retime(t, {}, { subject: "u2", orgId: ORG, role: "viewer" })).rejects.toThrow();
  });
});

describe("undoRetimeNative", () => {
  test("moves exactly the recorded rows back, once", async () => {
    const t = makeT(); await seed(t);
    await retime(t);
    expect(await undo(t)).toEqual({ restored: 2 });
    expect(await doc(t, "projectServices", "s1")).toMatchObject({ date: D0, endDate: D0 + DAY });
    expect(await doc(t, "crewAssignments", "c1")).toMatchObject({ startDate: D0, endDate: D0 + DAY });
    expect((await doc(t, "crewShifts", "sh1"))?.date).toBe(D0);
    await expect(undo(t)).rejects.toThrow(/already undone/i);
  });

  test("refuses, changing nothing, once a moved row was edited after the move", async () => {
    const t = makeT(); await seed(t);
    await retime(t);
    await t.run(async (ctx) => {
      const c = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", "c1")).first();
      await ctx.db.patch(c!._id, { startDate: D0 + 9 * DAY });
    });
    await expect(undo(t)).rejects.toThrow(/edited after the move/);
    expect((await doc(t, "projectServices", "s1"))?.date).toBe(D0 + 3 * DAY);
  });

  test("refuses another user, another org's audit row and a stale clock", async () => {
    const t = makeT(); await seed(t);
    await retime(t);
    await expect(t.withIdentity({ subject: "u2", orgId: ORG, role: "manager" } as never).mutation(W.undoRetimeNative, { orgId: ORG, projectId: "P1", auditId: "a1", now: NOW, actor: { userId: "u2", userName: "Bob" } } as never)).rejects.toThrow();
    await expect(undo(t, { projectId: "PX" })).rejects.toThrow();
    await expect(undo(t, { auditId: "nope" })).rejects.toThrow(/not found/i);
    await t.run(async (ctx) => {
      const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "a1")).first();
      const d = row!.details as { retime: { serverSavedAt: number } };
      await ctx.db.patch(row!._id, { details: { retime: { ...d.retime, serverSavedAt: Date.now() - 11 * 60_000 } } });
    });
    await expect(undo(t)).rejects.toThrow(/10 minutes/);
  });
});
