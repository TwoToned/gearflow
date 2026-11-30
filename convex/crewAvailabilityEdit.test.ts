// @vitest-environment node
//
// BK-P: crewAvailabilityWrites.updateNative + undoUpdateNative (edit an availability block, exact Undo).
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1";
const USER = "user_1";
const DAY = 86_400_000;
const T0 = 1_700_000_000_000;
const actor = { userId: USER, userName: "Alice" };
const asUser = { subject: USER, orgId: ORG, role: "manager" };
const asViewer = { subject: "user_v", orgId: ORG, role: "viewer" };
const asOther = { subject: "user_o", orgId: "org_2", role: "manager" };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}
async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "manager" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_v", role: "viewer" });
    await ctx.db.insert("members", { id: "m3", organizationId: "org_2", userId: "user_o", role: "manager" });
    await ctx.db.insert("crewMembers", { id: "cm1", organizationId: ORG, firstName: "Bo", lastName: "Crew", status: "ACTIVE", isActive: true });
    await ctx.db.insert("crewAvailabilities", { id: "av1", organizationId: ORG, crewMemberId: "cm1", startDate: T0, endDate: T0 + DAY, type: "UNAVAILABLE", reason: "Holiday", isAllDay: true, createdAt: T0, updatedAt: T0 });
  });
}
const row = (t: T) => t.run(async (ctx) => ctx.db.query("crewAvailabilities").withIndex("by_cuid", (q) => q.eq("id", "av1")).first());
const edit = (t: T, over: Record<string, unknown> = {}, who = asUser) =>
  t.withIdentity(who).mutation(api.crewAvailabilityWrites.updateNative, {
    id: "av1", orgId: ORG, startDate: T0, endDate: T0 + 3 * DAY, type: "UNAVAILABLE", reason: "Holiday", isAllDay: true, now: T0 + 1, actor, auditId: "a1", ...over,
  });
const undo = (t: T, over: Record<string, unknown> = {}, who = asUser) =>
  t.withIdentity(who).mutation(api.crewAvailabilityWrites.undoUpdateNative, { id: "av1", orgId: ORG, forwardAuditId: "a1", now: T0 + 2, actor, ...over });

describe("crewAvailabilityWrites.updateNative", () => {
  test("edits the block and clears a removed reason", async () => {
    const t = makeT(); await seed(t);
    expect(await edit(t, { reason: undefined })).toEqual({ id: "av1", changed: true });
    const r = await row(t);
    expect(r?.endDate).toBe(T0 + 3 * DAY);
    expect(r?.reason).toBeUndefined();
  });

  test("a no-change save reports changed: false and writes no audit row", async () => {
    const t = makeT(); await seed(t);
    expect(await edit(t, { endDate: T0 + DAY })).toEqual({ id: "av1", changed: false });
    const audit = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "a1")).first());
    expect(audit).toBeNull();
  });

  test("refuses an end before the start, a viewer, and another org", async () => {
    const t = makeT(); await seed(t);
    await expect(edit(t, { endDate: T0 - DAY })).rejects.toThrow(/before it starts/);
    await expect(edit(t, {}, asViewer)).rejects.toThrow();
    await expect(edit(t, {}, asOther)).rejects.toThrow();
    await expect(edit(t, { orgId: "org_2" }, asOther)).rejects.toThrow(/not found/i);
  });
});

describe("crewAvailabilityWrites.undoUpdateNative", () => {
  test("restores exactly the edited fields, once", async () => {
    const t = makeT(); await seed(t);
    await edit(t, { reason: "Trip", endDate: T0 + 2 * DAY });
    const res = await undo(t);
    expect(res.restored.sort()).toEqual(["endDate", "reason"]);
    const r = await row(t);
    expect(r).toMatchObject({ endDate: T0 + DAY, reason: "Holiday" });
    await expect(undo(t)).rejects.toThrow();
  });

  test("refuses after a later edit to the same field", async () => {
    const t = makeT(); await seed(t);
    await edit(t, { endDate: T0 + 2 * DAY });
    await edit(t, { endDate: T0 + 5 * DAY, auditId: "a2" });
    await expect(undo(t)).rejects.toThrow();
    expect((await row(t))?.endDate).toBe(T0 + 5 * DAY);
  });

  test("refuses another user, another org, and a forward row for a different block", async () => {
    const t = makeT(); await seed(t);
    await edit(t);
    await expect(undo(t, { actor: { userId: "user_2", userName: "Bob" } }, { subject: "user_2", orgId: ORG, role: "manager" })).rejects.toThrow();
    await expect(undo(t, { orgId: "org_2" }, asOther)).rejects.toThrow();
    await t.run(async (ctx) => { await ctx.db.insert("crewAvailabilities", { id: "av2", organizationId: ORG, crewMemberId: "cm1", startDate: T0, endDate: T0, type: "UNAVAILABLE", isAllDay: true }); });
    await expect(undo(t, { id: "av2" })).rejects.toThrow(/not found/i);
  });
});
