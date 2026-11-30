// @vitest-environment node
//
// BK-P: supplierRecordWrites.makeContactPrimaryNative + undoMakeContactPrimaryNative (exclusive primary, exact Undo).
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1", OTHER = "org_2", USER = "user_1";
const actor = { userId: USER, userName: "Alice" };
const NOW = Date.now();
const as = (role = "admin", userId = USER, orgId = ORG) => ({ subject: userId, orgId, role });

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}
async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "admin" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: "admin" });
    await ctx.db.insert("members", { id: "mv", organizationId: ORG, userId: "user_v", role: "viewer" });
    await ctx.db.insert("members", { id: "mo", organizationId: OTHER, userId: "user_o", role: "admin" });
    await ctx.db.insert("suppliers", { id: "s1", organizationId: ORG, name: "Scene", isActive: true });
    const c = (id: string, extra: Record<string, unknown> = {}) => ctx.db.insert("supplierContacts", { id, organizationId: ORG, supplierId: "s1", name: id, createdAt: 1, updatedAt: 1, ...extra } as never);
    await c("c1", { isPrimary: true });
    await c("c2");
    await c("c3");
  });
}
const prim = (t: T) => t.run(async (ctx) => (await ctx.db.query("supplierContacts").collect()).filter((c) => c.isPrimary).map((c) => c.id));
const make = (t: T, contactId: string, over: Record<string, unknown> = {}, who = as()) =>
  t.withIdentity(who).mutation(api.supplierRecordWrites.makeContactPrimaryNative, { orgId: ORG, supplierId: "s1", contactId, now: NOW, actor, auditId: "a1", ...over });
const undo = (t: T, contactId: string, over: Record<string, unknown> = {}, who = as()) =>
  t.withIdentity(who).mutation(api.supplierRecordWrites.undoMakeContactPrimaryNative, { orgId: ORG, supplierId: "s1", contactId, forwardAuditId: "a1", now: NOW + 1, actor, ...over });

describe("makeContactPrimaryNative", () => {
  test("exactly one primary after: the previous one is cleared", async () => {
    const t = makeT(); await seed(t);
    expect(await make(t, "c2")).toEqual({ changed: true });
    expect(await prim(t)).toEqual(["c2"]);
  });

  test("making the primary primary again changes nothing and writes no audit", async () => {
    const t = makeT(); await seed(t);
    expect(await make(t, "c1")).toEqual({ changed: false });
    expect(await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "a1")).first())).toBeNull();
  });

  test("refuses a viewer, another org, and a contact of another supplier", async () => {
    const t = makeT(); await seed(t);
    await expect(make(t, "c2", {}, as("viewer", "user_v"))).rejects.toThrow();
    await expect(make(t, "c2", {}, as("admin", "user_o", OTHER))).rejects.toThrow();
    await expect(make(t, "c2", { supplierId: "nope" })).rejects.toThrow(/not on this supplier/);
    expect(await prim(t)).toEqual(["c1"]);
  });
});

describe("undoMakeContactPrimaryNative", () => {
  test("restores the previous primary exactly, once", async () => {
    const t = makeT(); await seed(t);
    await make(t, "c2");
    await undo(t, "c2");
    expect(await prim(t)).toEqual(["c1"]);
    await expect(undo(t, "c2")).rejects.toThrow();
  });

  test("refuses once another contact was made primary since", async () => {
    const t = makeT(); await seed(t);
    await make(t, "c2");
    await make(t, "c3", { auditId: "a2" });
    await expect(undo(t, "c2")).rejects.toThrow();
    expect(await prim(t)).toEqual(["c3"]);
  });

  test("refuses another user and another org", async () => {
    const t = makeT(); await seed(t);
    await make(t, "c2");
    await expect(undo(t, "c2", { actor: { userId: "user_2", userName: "Bob" } }, as("admin", "user_2"))).rejects.toThrow(/Only the person/);
    await expect(undo(t, "c2", {}, as("admin", "user_o", OTHER))).rejects.toThrow();
    expect(await prim(t)).toEqual(["c2"]);
  });
});
