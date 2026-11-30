// @vitest-environment node
//
// BK-P: `Mark unconfirmed` (markUnconfirmedManyNative / undoMarkUnconfirmedManyNative) and the `unconfirm` row of the
// ONE call-verb table (convex/lib/crewCallTransitions.ts).
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { canCrewCall } from "./lib/crewCallTransitions";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1", OTHER = "org_2", USER = "user_1", USER2 = "user_2";
const D0 = Date.UTC(2026, 10, 16);
const actor = { userId: USER, userName: "Alice" };
const asUser = { subject: USER, orgId: ORG };
const asUser2 = { subject: USER2, orgId: ORG };
const asViewer = { subject: "user_v", orgId: ORG };
const asOther = { subject: "user_o", orgId: OTHER };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "manager" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: USER2, role: "manager" });
    await ctx.db.insert("members", { id: "mv", organizationId: ORG, userId: "user_v", role: "viewer" });
    await ctx.db.insert("members", { id: "mo", organizationId: OTHER, userId: "user_o", role: "manager" });
    await ctx.db.insert("crewMembers", { id: "c1", organizationId: ORG, firstName: "Bob", lastName: "Ryan", isActive: true });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "2341", name: "Launch", status: "CONFIRMED", isTemplate: false });
    const call = (id: string, extra: Record<string, unknown>) =>
      ctx.db.insert("crewAssignments", { id, organizationId: ORG, projectId: "p1", crewMemberId: "c1", status: "CONFIRMED", confirmedAt: D0 - 5, confirmedById: "boss", updatedAt: D0 - 5, ...extra } as never);
    await call("yes", { offeredAt: D0 - 20, respondedAt: D0 - 10 });
    await call("offered", { offeredAt: D0 - 20 });
    await call("direct", {});
    await call("acc", { status: "ACCEPTED" });
    await ctx.db.insert("crewAssignments", { id: "foreign", organizationId: OTHER, projectId: "pX", crewMemberId: "cX", status: "CONFIRMED" });
  });
}
const asg = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const mark = (t: T, ids: string[], who: { subject: string; orgId: string } = asUser) =>
  t.withIdentity(who).mutation(api.crewAssignmentsWrites.markUnconfirmedManyNative, { orgId: who.orgId, ids, now: D0, actor, auditId: "mu" });
const undo = (t: T, ids: string[], who: { subject: string; orgId: string } = asUser, stamp = D0) =>
  t.withIdentity(who).mutation(api.crewAssignmentsWrites.undoMarkUnconfirmedManyNative, { orgId: who.orgId, ids, stamp, now: D0 + 5, actor, auditId: "umu" });

describe("canCrewCall unconfirm", () => {
  test("only a CONFIRMED call has a confirmation to withdraw", () => {
    expect(canCrewCall("CONFIRMED", "unconfirm")).toBe(true);
    for (const s of ["PENDING", "OFFERED", "ACCEPTED", "DECLINED", "CANCELLED", "COMPLETED", null, undefined]) expect(canCrewCall(s, "unconfirm")).toBe(false);
  });
});

describe("markUnconfirmedManyNative", () => {
  test("goes back to the crew member's own last state and clears the confirmer stamp", async () => {
    const t = makeT(); await seed(t);
    const res = await mark(t, ["yes", "offered", "direct", "acc", "foreign"]);
    expect(res.unconfirmed.sort()).toEqual(["direct", "offered", "yes"]);
    expect(res.skipped.sort()).toEqual(["acc", "foreign"]);
    expect(await asg(t, "yes")).toMatchObject({ status: "ACCEPTED" });
    expect((await asg(t, "yes"))?.confirmedAt).toBeUndefined();
    expect((await asg(t, "yes"))?.confirmedById).toBeUndefined();
    expect((await asg(t, "offered"))?.status).toBe("OFFERED");
    expect((await asg(t, "direct"))?.status).toBe("PENDING");
    expect((await asg(t, "foreign"))?.status).toBe("CONFIRMED");
  });

  test("refuses a viewer and another org's caller", async () => {
    const t = makeT(); await seed(t);
    await expect(mark(t, ["yes"], asViewer)).rejects.toThrow();
    // Another org's caller naming this org is refused; naming their own org they reach nothing of ours.
    await expect(t.withIdentity(asOther).mutation(api.crewAssignmentsWrites.markUnconfirmedManyNative, { orgId: ORG, ids: ["yes"], now: D0, actor, auditId: "mu" })).rejects.toThrow();
    expect((await mark(t, ["yes"], asOther)).skipped).toEqual(["yes"]);
    expect((await asg(t, "yes"))?.status).toBe("CONFIRMED");
  });
});

describe("undoMarkUnconfirmedManyNative", () => {
  test("restores status and the confirm stamp exactly", async () => {
    const t = makeT(); await seed(t);
    await mark(t, ["yes", "direct"]);
    await undo(t, ["yes", "direct"]);
    expect(await asg(t, "yes")).toMatchObject({ status: "CONFIRMED", confirmedAt: D0 - 5, confirmedById: "boss" });
    expect(await asg(t, "direct")).toMatchObject({ status: "CONFIRMED", confirmedAt: D0 - 5 });
  });

  test("refuses the whole Undo when a call moved on, another user's mark, or a call never marked", async () => {
    const t = makeT(); await seed(t);
    await mark(t, ["yes", "offered"]);
    await expect(undo(t, ["yes"], asUser2)).rejects.toThrow(/Nothing to undo/);
    await expect(undo(t, ["acc"])).rejects.toThrow(/Nothing to undo/);
    await t.run(async (ctx) => { const d = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", "offered")).first(); await ctx.db.patch(d!._id, { updatedAt: D0 + 1 }); });
    await expect(undo(t, ["yes", "offered"])).rejects.toThrow(/changed after/);
    expect((await asg(t, "yes"))?.status).toBe("ACCEPTED"); // all-or-nothing
  });

  test("refuses another org's caller", async () => {
    const t = makeT(); await seed(t);
    await mark(t, ["yes"]);
    await expect(t.withIdentity(asOther).mutation(api.crewAssignmentsWrites.undoMarkUnconfirmedManyNative, { orgId: ORG, ids: ["yes"], stamp: D0, now: D0 + 5, actor, auditId: "umu" })).rejects.toThrow();
    await expect(undo(t, ["yes"], asOther)).rejects.toThrow(/not found/i);
  });
});
