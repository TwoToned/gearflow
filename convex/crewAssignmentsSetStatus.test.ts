// @vitest-environment node
//
// Logistics redesign: a crew call's status set BY HAND (`setStatusManyNative`, the `set` row of the ONE
// call-verb table) with an exact, ids-only Undo (`undoSetStatusManyNative`, per call through `fieldEditUndo`).
// No mail, no recalc.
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
const actor2 = { userId: USER2, userName: "Ben" };
const asUser = { subject: USER, orgId: ORG };
const asUser2 = { subject: USER2, orgId: ORG };
const asViewer = { subject: "user_v", orgId: ORG };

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
    await ctx.db.insert("crewMembers", { id: "c1", organizationId: ORG, firstName: "Bob", lastName: "Ryan", isActive: true });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "2341", name: "Launch", status: "CONFIRMED", isTemplate: false });
    await ctx.db.insert("projectServices", {
      id: "s1", organizationId: ORG, projectId: "p1", lineageId: "s1", type: "DELIVERY", title: "Load in", status: "PLANNED",
      quantity: 1, showOnDocuments: true, taxable: true, costTotal: 380, sortOrder: 0, createdAt: D0, updatedAt: D0,
    });
    const call = (id: string, extra: Record<string, unknown>) =>
      ctx.db.insert("crewAssignments", { id, organizationId: ORG, projectId: "p1", crewMemberId: "c1", status: "PENDING", serviceId: "s1", estimatedCost: 380, updatedAt: D0 - 5, ...extra } as never);
    await call("pend", {});
    await call("off", { status: "OFFERED", offeredAt: D0 - 20 });
    await call("conf", { status: "CONFIRMED", confirmedAt: D0 - 5, confirmedById: "boss" });
    await call("was", { status: "DECLINED", confirmedAt: D0 - 50, confirmedById: "boss" });
    await ctx.db.insert("crewAssignments", { id: "foreign", organizationId: OTHER, projectId: "pX", crewMemberId: "cX", status: "PENDING" });
  });
}
const asg = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const set = (t: T, ids: string[], status: "PENDING" | "OFFERED" | "ACCEPTED" | "DECLINED" | "CONFIRMED" | "CANCELLED" | "COMPLETED", who = asUser, a = actor, auditId = "ss") =>
  t.withIdentity(who).mutation(api.crewAssignmentsWrites.setStatusManyNative, { orgId: ORG, ids, status, now: D0, actor: a, auditId });
const undo = (t: T, items: { id: string; auditId: string }[], who = asUser, a = actor) =>
  t.withIdentity(who).mutation(api.crewAssignmentsWrites.undoSetStatusManyNative, { orgId: ORG, items, now: D0 + 5, actor: a });

const ALL = ["PENDING", "OFFERED", "ACCEPTED", "DECLINED", "CONFIRMED", "CANCELLED", "COMPLETED"];

describe("canCrewCall set", () => {
  test("a status can be set by hand from every status", () => {
    for (const s of [...ALL, null, undefined]) expect(canCrewCall(s, "set")).toBe(true);
  });
});

describe("setStatusManyNative", () => {
  test("PENDING → CONFIRMED stamps the confirmer; one audit row per changed call; no mail, no cost change", async () => {
    const t = makeT(); await seed(t);
    const res = await set(t, ["pend", "off"], "CONFIRMED");
    expect(res.changed).toEqual([{ id: "pend", auditId: "ss:pend" }, { id: "off", auditId: "ss:off" }]);
    expect(res.skipped).toEqual([]);
    expect(await asg(t, "pend")).toMatchObject({ status: "CONFIRMED", confirmedAt: D0, confirmedById: USER, updatedAt: D0 });
    const logs = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_organizationId", (q) => q.eq("organizationId", ORG)).collect());
    expect(logs.map((l) => l.id).sort()).toEqual(["ss:off", "ss:pend"]);
    expect(logs.find((l) => l.id === "ss:pend")).toMatchObject({ entityType: "crew_assignment", entityId: "pend", projectId: "p1" });
    const s1 = await t.run(async (ctx) => ctx.db.query("projectServices").withIndex("by_cuid", (q) => q.eq("id", "s1")).first());
    expect(s1?.costTotal).toBe(380);
    expect((await asg(t, "off"))?.offeredAt).toBe(D0 - 20);
  });

  test("the same status, a foreign id and a missing id are skipped and named", async () => {
    const t = makeT(); await seed(t);
    const res = await set(t, ["conf", "foreign", "nope", "pend"], "CONFIRMED");
    expect(res.changed.map((c) => c.id)).toEqual(["pend"]);
    expect(res.skipped).toEqual([
      { id: "conf", reason: "already confirmed" },
      { id: "foreign", reason: "not found" },
      { id: "nope", reason: "not found" },
    ]);
    expect((await asg(t, "foreign"))?.status).toBe("PENDING");
  });

  test("CONFIRMED on a call that already has a confirmedAt keeps the stamp; Undo restores the status only", async () => {
    const t = makeT(); await seed(t);
    const res = await set(t, ["was"], "CONFIRMED");
    expect(await asg(t, "was")).toMatchObject({ status: "CONFIRMED", confirmedAt: D0 - 50, confirmedById: "boss" });
    const u = await undo(t, res.changed);
    expect(u).toEqual({ restored: ["was"], kept: [] });
    expect(await asg(t, "was")).toMatchObject({ status: "DECLINED", confirmedAt: D0 - 50, confirmedById: "boss" });
  });

  test("Undo restores each status and clears a stamp it added", async () => {
    const t = makeT(); await seed(t);
    const res = await set(t, ["pend", "off"], "CONFIRMED");
    expect(await undo(t, res.changed)).toEqual({ restored: ["pend", "off"], kept: [] });
    const pend = await asg(t, "pend");
    expect(pend?.status).toBe("PENDING");
    expect(pend?.confirmedAt).toBeUndefined();
    expect(pend?.confirmedById).toBeUndefined();
    expect((await asg(t, "off"))?.status).toBe("OFFERED");
  });

  test("Undo keeps a call changed since and names it, restores the rest; a second Undo is refused", async () => {
    const t = makeT(); await seed(t);
    const res = await set(t, ["pend", "off"], "CANCELLED");
    await set(t, ["off"], "DECLINED", asUser2, actor2, "ss2"); // someone else moved it on
    const u = await undo(t, res.changed);
    expect(u.restored).toEqual(["pend"]);
    expect(u.kept).toHaveLength(1);
    expect(u.kept[0].id).toBe("off");
    expect(u.kept[0].reason).toMatch(/changed since/);
    expect((await asg(t, "off"))?.status).toBe("DECLINED");
    expect((await asg(t, "pend"))?.status).toBe("PENDING");
    const again = await undo(t, res.changed);
    expect(again.restored).toEqual([]);
    expect(again.kept.find((k) => k.id === "pend")?.reason).toMatch(/already undone/);
  });

  test("Undo by another person keeps every call", async () => {
    const t = makeT(); await seed(t);
    const res = await set(t, ["pend"], "CONFIRMED");
    const u = await undo(t, res.changed, asUser2, actor2);
    expect(u.restored).toEqual([]);
    expect(u.kept[0].reason).toMatch(/person who made a change/);
    expect((await asg(t, "pend"))?.status).toBe("CONFIRMED");
  });

  test("needs crew:update", async () => {
    const t = makeT(); await seed(t);
    await expect(set(t, ["pend"], "CONFIRMED", asViewer)).rejects.toThrow();
    expect((await asg(t, "pend"))?.status).toBe("PENDING");
  });
});
