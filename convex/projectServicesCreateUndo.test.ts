// @vitest-environment node
//
// Logistics redesign: a service added from the `+ Add` popover has an exact Undo
// (`undoCreateServiceNative`, ids only), sharing ONE helper with Duplicate's Undo. It removes the service
// only while it is still exactly as created: never edited, no crew on it, not linked to a line.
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
const USER2 = "user_2";
const NOW = 1_700_000_000_000;
const asUser = (orgId: string, userId = USER) => ({ subject: userId, orgId });
const ACTOR = { userId: USER, userName: "Alice" };
const ACTOR2 = { userId: USER2, userName: "Ben" };

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: "manager" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: USER2, role: "manager" });
    await ctx.db.insert("members", { id: "mo", organizationId: OTHER, userId: USER, role: "manager" });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P-1", name: "Gig", status: "QUOTED", total: 0, taxRate: 10, liveVersionId: "v-p1" });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    await ctx.db.insert("crewMembers", { id: "cm1", organizationId: ORG, firstName: "Bob", lastName: "Roe", status: "ACTIVE", defaultDayRate: 400 });
  });
}

const svc = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectServices").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const project = (t: T) => t.run(async (ctx) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first());
const create = (t: T, over: Record<string, unknown> = {}) =>
  t.withIdentity(asUser(ORG)).mutation(api.projectServicesWrites.createServiceNative, {
    id: "s1", orgId: ORG, projectId: "p1", type: "DELIVERY", title: "Delivery", showOnDocuments: true, quantity: 1, taxable: true,
    unitPrice: 250, now: NOW, actor: ACTOR, auditId: "c1", ...over,
  } as never);
const undo = (t: T, over: Record<string, unknown> = {}, who = asUser(ORG)) =>
  t.withIdentity(who).mutation(api.projectServicesWrites.undoCreateServiceNative, { id: "s1", orgId: ORG, forwardAuditId: "c1", now: NOW + 5, actor: ACTOR, ...over } as never);

describe("createServiceNative audit row", () => {
  test("writes ONE row carrying the exact-Undo op (action kept 'created', filterable by project)", async () => {
    const t = makeT(); await seed(t);
    await create(t);
    const log = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "c1")).first());
    expect(log).toMatchObject({ action: "created", entityType: "service", entityId: "s1", projectId: "p1" });
    expect(log?.summary).toMatch(/Created .* service "Delivery"/);
    expect((log?.details as { rowOp?: { op: string; table: string; rowId: string } }).rowOp).toMatchObject({ op: "add", table: "projectServices", rowId: "s1" });
  });
});

describe("undoCreateServiceNative", () => {
  test("removes the untouched service and recalcs the job", async () => {
    const t = makeT(); await seed(t);
    await create(t);
    expect((await project(t))?.total).toBeGreaterThan(0);
    expect(await undo(t)).toEqual({ removed: true });
    expect(await svc(t, "s1")).toBeNull();
    expect((await project(t))?.total ?? 0).toBe(0);
  });

  test("refuses once the service was edited, and keeps it", async () => {
    const t = makeT(); await seed(t);
    await create(t);
    await t.withIdentity(asUser(ORG)).mutation(api.projectServicesWrites.updateServiceNative, {
      id: "s1", orgId: ORG, type: "DELIVERY", title: "Delivery to venue", showOnDocuments: true, quantity: 1, taxable: true, unitPrice: 250,
      now: NOW + 1, actor: ACTOR, auditId: "u1",
    } as never);
    await expect(undo(t)).rejects.toThrow(/it was edited/);
    expect((await svc(t, "s1"))?.title).toBe("Delivery to venue");
  });

  test("refuses once crew was added to it, and keeps both", async () => {
    const t = makeT(); await seed(t);
    await create(t);
    await t.run(async (ctx) => { await ctx.db.insert("crewAssignments", { id: "a1", organizationId: ORG, projectId: "p1", crewMemberId: "cm1", serviceId: "s1", status: "PENDING" }); });
    await expect(undo(t)).rejects.toThrow(/crew was added/);
    expect(await svc(t, "s1")).toBeTruthy();
  });

  test("a service created WITH crew has no Undo (crew is on it)", async () => {
    const t = makeT(); await seed(t);
    await create(t, { crew: [{ id: "a1", crewMemberId: "cm1" }] });
    await expect(undo(t)).rejects.toThrow(/crew was added/);
    expect(await svc(t, "s1")).toBeTruthy();
  });

  test("refuses once it was linked to a line", async () => {
    const t = makeT(); await seed(t);
    await create(t);
    await t.run(async (ctx) => { const s = await ctx.db.query("projectServices").withIndex("by_cuid", (q) => q.eq("id", "s1")).first(); await ctx.db.patch(s!._id, { lineItemId: "li1" }); });
    await expect(undo(t)).rejects.toThrow(/linked to a line/);
  });

  test("only the author, only once, never another org", async () => {
    const t = makeT(); await seed(t);
    await create(t);
    await expect(undo(t, { actor: ACTOR2 }, asUser(ORG, USER2))).rejects.toThrow(/person who made a change/);
    await expect(undo(t, { orgId: OTHER }, asUser(OTHER))).rejects.toThrow(/no longer exists/);
    expect(await svc(t, "s1")).toBeTruthy();
    expect(await undo(t)).toEqual({ removed: true });
    await expect(undo(t)).rejects.toThrow(/no longer exists/);
  });

  test("a second Undo of a re-created id is refused as already undone", async () => {
    const t = makeT(); await seed(t);
    await create(t);
    await undo(t);
    await create(t, { auditId: "c2" });
    await expect(undo(t)).rejects.toThrow(/already undone/);
    expect(await svc(t, "s1")).toBeTruthy();
  });

  test("never accepts Duplicate's or another service's audit row", async () => {
    const t = makeT(); await seed(t);
    await create(t);
    await create(t, { id: "s2", auditId: "c2" });
    await expect(undo(t, { forwardAuditId: "c2" })).rejects.toThrow(/not found/);
    expect(await svc(t, "s1")).toBeTruthy();
  });
});
