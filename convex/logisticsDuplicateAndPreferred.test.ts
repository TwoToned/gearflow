// @vitest-environment node
//
// BK-L (Logistics): Duplicate service (`duplicateServiceNative` + its exact Undo) and the `preferred`
// flag on a crew call (`setPreferredNative` + its exact Undo).
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";

const modules = import.meta.glob("./**/*.ts");
function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
type T = ReturnType<typeof makeT>;

const ORG = "org_1";
const OTHER = "org_other";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = (orgId: string, userId = USER) => ({ subject: userId, orgId });
const ACTOR = { userId: USER, userName: "Alice" };

async function seed(t: T, role = "manager", extra: Record<string, unknown> = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role });
    await ctx.db.insert("projects", {
      id: "p1", organizationId: ORG, projectNumber: "P-1", name: "Gig", status: "QUOTED", total: 0, taxRate: 10, liveVersionId: "v-p1", ...extra,
    });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    await ctx.db.insert("crewMembers", { id: "cm1", organizationId: ORG, firstName: "Bob", lastName: "Roe", status: "ACTIVE" });
    await ctx.db.insert("projectServices", {
      id: "s1", organizationId: ORG, projectId: "p1", versionId: "v-p1", lineageId: "s1", type: "DELIVERY", title: "Load in",
      status: "CONFIRMED", date: NOW, startTime: "08:00", endTime: "10:00", address: "1 Dock St", notes: "Back door",
      unitPrice: 600, quantity: 1, showOnDocuments: true, taxable: true, costTotal: 380, lineTotal: 600, crewCountRequired: 2, crewRoleId: undefined,
      clientContactName: "Priya", sortOrder: 0, createdAt: NOW, updatedAt: NOW,
    });
  });
}

const svc = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectServices").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const allSvcs = (t: T) => t.run(async (ctx) => ctx.db.query("projectServices").collect());
const dup = (t: T, over: Record<string, unknown> = {}, who = asUser(ORG)) =>
  t.withIdentity(who).mutation(api.projectServicesWrites.duplicateServiceNative, { id: "s1", orgId: ORG, newId: "s2", now: NOW, actor: ACTOR, auditId: "dup1", ...over } as never);
const undoDup = (t: T, over: Record<string, unknown> = {}, who = asUser(ORG)) =>
  t.withIdentity(who).mutation(api.projectServicesWrites.undoDuplicateServiceNative, { id: "s2", orgId: ORG, forwardAuditId: "dup1", now: NOW + 5, actor: ACTOR, ...over } as never);

describe("duplicateServiceNative", () => {
  test("copies the service onto the same job + version as PLANNED, with no crew calls", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("crewAssignments", { id: "a1", organizationId: ORG, projectId: "p1", crewMemberId: "cm1", serviceId: "s1", status: "CONFIRMED" });
    });
    expect(await dup(t)).toEqual({ id: "s2" });
    const c = await svc(t, "s2");
    expect(c).toMatchObject({
      projectId: "p1", versionId: "v-p1", lineageId: "s2", type: "DELIVERY", title: "Load in (copy)", status: "PLANNED",
      startTime: "08:00", endTime: "10:00", address: "1 Dock St", notes: "Back door", crewCountRequired: 2, clientContactName: "Priya", sortOrder: 1,
    });
    // The source had crew: its crew-derived cost is NOT carried onto a crew-less copy; the typed price is.
    expect(c?.costTotal).toBeUndefined();
    expect(c).toMatchObject({ unitPrice: 600, lineTotal: 600 });
    const calls = await t.run(async (ctx) => ctx.db.query("crewAssignments").withIndex("by_serviceId", (q) => q.eq("serviceId", "s2")).collect());
    expect(calls).toHaveLength(0);
    // The source is untouched.
    expect((await svc(t, "s1"))?.title).toBe("Load in");
  });

  test("a crew-less source keeps its own manual cost", async () => {
    const t = makeT(); await seed(t);
    await dup(t);
    expect((await svc(t, "s2"))?.costTotal).toBe(380);
  });

  test("on a pricing-locked job the copy lands at $0 like every other add", async () => {
    const t = makeT(); await seed(t, "manager", { pricingLocked: true });
    await dup(t);
    const c = await svc(t, "s2");
    expect(c?.unitPrice).toBeUndefined();
    expect(c?.lineTotal).toBeUndefined();
    expect(c?.costTotal).toBeUndefined();
  });

  test("writes ONE audit row carrying the exact-Undo op, filterable by project", async () => {
    const t = makeT(); await seed(t);
    await dup(t);
    const log = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "dup1")).first());
    expect(log).toMatchObject({ entityType: "service", entityId: "s2", projectId: "p1", userId: USER });
    expect((log?.details as { rowOp: { op: string; table: string; rowId: string } }).rowOp).toMatchObject({ op: "add", table: "projectServices", rowId: "s2" });
  });

  test("refuses another org's service, an id that already exists, and a caller without project:update", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => { await ctx.db.insert("members", { id: "mx", organizationId: OTHER, userId: USER, role: "owner" }); });
    await expect(dup(t, { orgId: OTHER }, asUser(OTHER))).rejects.toThrow(/not found/i);
    await expect(dup(t, { newId: "s1" })).rejects.toThrow(/already exists/i);
    await t.run(async (ctx) => { const m = await ctx.db.query("members").collect(); await ctx.db.patch(m[0]._id, { role: "viewer" }); });
    await expect(dup(t)).rejects.toThrow();
    expect(await allSvcs(t)).toHaveLength(1);
  });
});

describe("undoDuplicateServiceNative (exact Undo)", () => {
  test("removes the untouched copy, once", async () => {
    const t = makeT(); await seed(t);
    await dup(t);
    expect(await undoDup(t)).toEqual({ removed: true });
    expect(await svc(t, "s2")).toBeNull();
    expect(await svc(t, "s1")).not.toBeNull();
    await expect(undoDup(t)).rejects.toThrow(/no longer exists/i);
  });

  test("refuses once the copy was edited, got crew, or was linked, and keeps it", async () => {
    const t = makeT(); await seed(t);
    await dup(t);
    await t.run(async (ctx) => { const s = await ctx.db.query("projectServices").withIndex("by_cuid", (q) => q.eq("id", "s2")).first(); await ctx.db.patch(s!._id, { updatedAt: NOW + 1 }); });
    await expect(undoDup(t)).rejects.toThrow(/it was edited/);
    await t.run(async (ctx) => { const s = await ctx.db.query("projectServices").withIndex("by_cuid", (q) => q.eq("id", "s2")).first(); await ctx.db.patch(s!._id, { updatedAt: NOW }); });
    await t.run(async (ctx) => { await ctx.db.insert("crewAssignments", { id: "a2", organizationId: ORG, projectId: "p1", crewMemberId: "cm1", serviceId: "s2", status: "PENDING" }); });
    await expect(undoDup(t)).rejects.toThrow(/crew was added/);
    expect(await svc(t, "s2")).not.toBeNull();
  });

  test("only the author, never another org, never an unrelated audit row", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: "owner" });
      await ctx.db.insert("members", { id: "mx", organizationId: OTHER, userId: USER, role: "owner" });
    });
    await dup(t);
    await expect(undoDup(t, { actor: { userId: "user_2", userName: "Bob" } }, asUser(ORG, "user_2"))).rejects.toThrow(/only the person who made a change/i);
    await expect(undoDup(t, { orgId: OTHER }, asUser(OTHER))).rejects.toThrow(/no longer exists/i);
    await expect(undoDup(t, { forwardAuditId: "nope" })).rejects.toThrow(/not found/i);
    expect(await svc(t, "s2")).not.toBeNull();
  });
});

describe("setPreferredNative / undoSetPreferredNative", () => {
  async function seedCall(t: T) {
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("crewAssignments", { id: "a1", organizationId: ORG, projectId: "p1", crewMemberId: "cm1", serviceId: "s1", status: "PENDING", createdAt: NOW, updatedAt: NOW });
    });
  }
  const call = (t: T) => t.run(async (ctx) => ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", "a1")).first());
  const set = (t: T, preferred: boolean, auditId = "pf1", who = asUser(ORG)) =>
    t.withIdentity(who).mutation(api.crewAssignmentsWrites.setPreferredNative, { id: "a1", orgId: ORG, preferred, now: NOW + 1, actor: ACTOR, auditId });
  const undo = (t: T, who = asUser(ORG), over: Record<string, unknown> = {}) =>
    t.withIdentity(who).mutation(api.crewAssignmentsWrites.undoSetPreferredNative, { id: "a1", orgId: ORG, auditId: "pf1", now: NOW + 2, actor: ACTOR, ...over } as never);

  test("marks the call preferred, stores false as ABSENT, and an unchanged call writes nothing", async () => {
    const t = makeT(); await seedCall(t);
    expect(await set(t, true)).toEqual({ id: "a1", auditId: "pf1" });
    expect((await call(t))?.preferred).toBe(true);
    expect(await set(t, true, "pf2")).toEqual({ id: "a1", auditId: null }); // already preferred: no audit, no Undo
    expect(await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "pf2")).first())).toBeNull();
    await set(t, false, "pf3");
    expect(Object.keys((await call(t)) ?? {})).not.toContain("preferred");
  });

  test("Undo restores the prior value exactly, once, and refuses after a later change", async () => {
    const t = makeT(); await seedCall(t);
    await set(t, true);
    await set(t, false, "pf2");
    await expect(undo(t)).rejects.toThrow(/changed since/i); // a later edit moved it
    expect((await call(t))?.preferred).toBeUndefined();

    await set(t, true, "pf3");
    await expect(undo(t, asUser(ORG), { auditId: "pf3" })).resolves.toEqual({ restored: ["preferred"] });
    expect((await call(t))?.preferred).toBeUndefined();
    await expect(undo(t, asUser(ORG), { auditId: "pf3" })).rejects.toThrow(/already undone/i);
  });

  test("author only, never cross-org, crew:update required, no pay or status touched", async () => {
    const t = makeT(); await seedCall(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: "owner" });
      await ctx.db.insert("members", { id: "mx", organizationId: OTHER, userId: USER, role: "owner" });
    });
    await set(t, true);
    await expect(undo(t, asUser(ORG, "user_2"), { actor: { userId: "user_2", userName: "Bob" } })).rejects.toThrow(/only the person who made a change/i);
    await expect(t.withIdentity(asUser(OTHER)).mutation(api.crewAssignmentsWrites.setPreferredNative, { id: "a1", orgId: OTHER, preferred: false, now: NOW, actor: ACTOR, auditId: "z" })).rejects.toThrow(/not found/i);
    await t.run(async (ctx) => { const m = await ctx.db.query("members").collect(); await ctx.db.patch(m[0]._id, { role: "viewer" }); });
    await expect(set(t, false, "pf9")).rejects.toThrow();
    expect(await call(t)).toMatchObject({ preferred: true, status: "PENDING" });
  });
});
