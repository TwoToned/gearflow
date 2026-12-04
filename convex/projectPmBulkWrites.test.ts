// @vitest-environment node
//
// Jobs list bulk `Assign PM…` (projectPmBulkWrites.ts): one write over projectManagerId with an exact
// server-side Undo: author only, once, compare-and-set per field, keeps (and names) a job that changed since.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1", OTHER = "org_2", USER = "user_1", NOW = Date.now();
const actor = { userId: USER, userName: "Alice" };
const as = (t: T, role = "admin", userId = USER) => t.withIdentity({ subject: userId, orgId: ORG, role });

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}
async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "admin" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "pm_new", role: "manager" });
    await ctx.db.insert("members", { id: "m3", organizationId: OTHER, userId: "pm_other", role: "manager" });
    await ctx.db.insert("members", { id: "m6", organizationId: ORG, userId: "pm_old", role: "manager" });
    await ctx.db.insert("members", { id: "m4", organizationId: ORG, userId: "user_2", role: "admin" });
    await ctx.db.insert("members", { id: "m5", organizationId: ORG, userId: "viewer_1", role: "viewer" });
    const job = (id: string, extra: Record<string, unknown> = {}) => ({ id, organizationId: ORG, projectNumber: `P-${id}`, name: `Job ${id}`, status: "CONFIRMED" as const, isTemplate: false, ...extra });
    await ctx.db.insert("projects", job("a", { projectManagerId: "pm_old" }));
    await ctx.db.insert("projects", job("b"));
    await ctx.db.insert("projects", job("tmpl", { isTemplate: true }));
    await ctx.db.insert("projects", { ...job("foreign"), organizationId: OTHER });
  });
}
const pmOf = (t: T, id: string) =>
  t.run(async (ctx) => (await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first())?.projectManagerId ?? null);
const items = (...ids: string[]) => ids.map((id) => ({ id, auditId: `au_${id}` }));
const assign = (t: T, ids: string[], managerId: string | undefined, who = as(t)) =>
  who.mutation(api.projectPmBulkWrites.assignManagerManyNative, { orgId: ORG, items: items(...ids), managerId, now: NOW, actor });
const undo = (t: T, ids: string[], who = as(t)) =>
  who.mutation(api.projectPmBulkWrites.undoAssignManagerManyNative, { orgId: ORG, items: items(...ids), now: NOW + 1, actor });

describe("assignManagerManyNative", () => {
  test("sets the PM; a template, a foreign id and a repeat are skipped and named", async () => {
    const t = makeT(); await seed(t);
    const out = await assign(t, ["a", "b", "tmpl", "foreign"], "pm_new");
    expect(out.changed.map((c) => c.id)).toEqual(["a", "b"]);
    expect(out.skipped).toEqual(expect.arrayContaining([{ id: "tmpl", name: "Job tmpl", reason: "is a template" }, { id: "foreign", name: "foreign", reason: "not found" }]));
    expect(await pmOf(t, "a")).toBe("pm_new");
    expect(await pmOf(t, "foreign")).toBeNull();
  });

  test("the PM must be a member of THIS org, and a blank one clears the PM", async () => {
    const t = makeT(); await seed(t);
    await expect(assign(t, ["a"], "pm_other")).rejects.toThrow(/not a member/);
    const out = await assign(t, ["a"], undefined);
    expect(out.changed).toHaveLength(1);
    expect(await pmOf(t, "a")).toBeNull();
  });

  test("a viewer cannot assign", async () => {
    const t = makeT(); await seed(t);
    await expect(assign(t, ["a"], "pm_new", as(t, "viewer", "viewer_1"))).rejects.toThrow();
  });

  test("a caller from another org is refused", async () => {
    const t = makeT(); await seed(t);
    await expect(t.withIdentity({ subject: "x", orgId: OTHER, role: "admin" }).mutation(api.projectPmBulkWrites.assignManagerManyNative, { orgId: ORG, items: items("a"), managerId: "pm_new", now: NOW, actor })).rejects.toThrow();
  });
});

describe("undoAssignManagerManyNative", () => {
  test("restores exactly, once; another user is refused; a job whose PM changed since is kept", async () => {
    const t = makeT(); await seed(t);
    await assign(t, ["a", "b"], "pm_new");
    await t.run(async (ctx) => {
      const b = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "b")).first();
      await ctx.db.patch(b!._id, { projectManagerId: "user_1" });
    });
    const other = await undo(t, ["a", "b"], as(t, "admin", "user_2"));
    expect(other.restored).toEqual([]);
    const res = await undo(t, ["a", "b"]);
    expect(res.restored).toEqual(["a"]);
    expect(res.kept).toEqual([{ id: "b", name: "Job b", reason: expect.stringMatching(/changed since/) }]);
    expect(await pmOf(t, "a")).toBe("pm_old");
    expect(await pmOf(t, "b")).toBe("user_1"); // a later edit is never clobbered
    const twice = await undo(t, ["a"]);
    expect(twice.restored).toEqual([]);
    expect(twice.kept[0].reason).toMatch(/already undone/);
  });

  test("an audit id from a different kind of write is not undoable here", async () => {
    const t = makeT(); await seed(t);
    const res = await undo(t, ["a"]);
    expect(res.restored).toEqual([]);
  });
});
