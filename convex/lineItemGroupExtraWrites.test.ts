// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { buildFinanceLines } from "./lib/financeSnapshot";

const modules = import.meta.glob("./**/*.ts");
function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
type T = ReturnType<typeof makeT>;
const ORG = "org_1";
const OTHER = "org_2";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = (orgId: string, sub = USER) => ({ subject: sub, orgId });

/** A priced group ($1,000 bundle) holding a rated par ($300 own line) and a custom hazer ($120), a loose line ($50) and a kit member. */
async function seed(t: T, opts: { locked?: boolean; role?: string } = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: opts.role ?? "manager" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: "manager" });
    await ctx.db.insert("projects", {
      id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, liveVersionId: "v-p1",
      pricingLocked: opts.locked ? true : undefined, createdAt: NOW, updatedAt: NOW,
    });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u" });
    await ctx.db.insert("projectGroups", { id: "g1", organizationId: ORG, projectId: "p1", versionId: "v-p1", lineageId: "g1", title: "Package", price: 1000, quantity: 1, sortOrder: 0 });
    const line = (id: string, extra: Record<string, unknown> = {}) => ({
      versionId: "v-p1", lineageId: id, id, organizationId: ORG, projectId: "p1", description: id, status: "CONFIRMED", type: "EQUIPMENT",
      isKitChild: false, isOptional: false, quantity: 1, ...extra,
    });
    await ctx.db.insert("projectLineItems", line("par", { groupId: "g1", modelId: "mod1", lineTotal: 300 }) as never);
    await ctx.db.insert("projectLineItems", line("hazer", { groupId: "g1", isCustomItem: true, lineTotal: 120 }) as never);
    await ctx.db.insert("projectLineItems", line("loose", { lineTotal: 50, modelId: "mod1" }) as never);
    await ctx.db.insert("projectLineItems", line("kitparent", { groupId: "g1", kitId: "k1", lineTotal: 10 }) as never);
  });
}

const row = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const revenue = (t: T) => t.run(async (ctx) => (await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first())?.equipmentRevenue);
const setExtra = (t: T, id: string, extra: boolean, over: { orgId?: string; sub?: string; auditId?: string } = {}) => {
  const orgId = over.orgId ?? ORG;
  const sub = over.sub ?? USER;
  return t.withIdentity(asUser(orgId, sub)).mutation(api.lineItemGroupExtraWrites.setChargeAsExtraNative, {
    id, orgId, extra, actor: { userId: sub, userName: "Alice" }, auditId: over.auditId ?? `au-${id}`, now: NOW,
  });
};
const undo = (t: T, id: string, sub = USER, orgId = ORG) =>
  t.withIdentity(asUser(orgId, sub)).mutation(api.lineItemGroupExtraWrites.undoChargeAsExtraNative, {
    id, orgId, forwardAuditId: `au-${id}`, actor: { userId: sub, userName: "Alice" }, now: NOW,
  });

describe("setChargeAsExtraNative", () => {
  test("the extra bills its own line total on top of a priced bundle, and Include in bundle takes it back", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => { await (await import("./lib/recalc")).recalcProjectTotals(ctx, "p1", ORG, null, NOW); });
    expect(await revenue(t)).toBe(1050); // bundle 1000 + loose 50; the par rides inside the bundle
    const res = await setExtra(t, "par", true);
    expect(res.changed).toBe(true);
    expect((await row(t, "par"))?.chargeAsExtra).toBe(true);
    expect(await revenue(t)).toBe(1350); // + the par's own 300
    await setExtra(t, "par", false, { auditId: "au-par-2" });
    expect((await row(t, "par"))?.chargeAsExtra).toBeUndefined(); // off is ABSENT, never false
    expect(await revenue(t)).toBe(1050);
  });

  test("a custom item in a priced group is included until it is charged as an extra", async () => {
    const t = makeT();
    await seed(t);
    await setExtra(t, "hazer", true);
    await t.run(async (ctx) => { await (await import("./lib/recalc")).recalcProjectTotals(ctx, "p1", ORG, null, NOW); });
    expect(await revenue(t)).toBe(1170); // 1000 + 50 + 120
  });

  test("the finance snapshot (quote / invoice rows) carries the extra as its own line and still sums to the subtotal", async () => {
    const t = makeT();
    await seed(t);
    await setExtra(t, "par", true);
    const lines = await t.run((ctx) => buildFinanceLines(ctx, "p1", ORG));
    expect(lines.map((l) => [l.sourceType, l.sourceLineItemId, l.lineTotal])).toEqual([
      ["GROUP", "g1", 1000],
      ["EQUIPMENT", "par", 300],
      ["EQUIPMENT", "loose", 50],
    ]);
    const project = await t.run(async (ctx) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first());
    expect(lines.reduce((s, l) => s + l.lineTotal, 0)).toBe(project?.equipmentRevenue);
  });

  test("allocation: the extra earns its own price and takes nothing from the bundle", async () => {
    const t = makeT();
    await seed(t);
    await setExtra(t, "par", true);
    // The bundle's only paying gear was the par; now it is billed separately the group has no gear: the par earns 300 DIRECT.
    expect(await row(t, "par")).toMatchObject({ allocatedRevenue: 300, allocationBasis: "DIRECT" });
  });

  test("refuses on a pricing-locked live version, changing nothing", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    await expect(setExtra(t, "par", true)).rejects.toThrow(/locked/i);
    expect((await row(t, "par"))?.chargeAsExtra).toBeUndefined();
  });

  test("a non-live version is exempt from the lock", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    await t.run(async (ctx) => {
      await ctx.db.insert("projectVersions", { id: "v2", organizationId: ORG, projectId: "p1", number: 2, contentState: "ready", createdAt: NOW, createdById: "u" });
      await ctx.db.insert("projectLineItems", { versionId: "v2", lineageId: "n", id: "n", organizationId: ORG, projectId: "p1", description: "n", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false, groupId: "g1", lineTotal: 5 } as never);
    });
    await expect(setExtra(t, "n", true)).resolves.toMatchObject({ changed: true });
  });

  test("only a gear or custom member of a group can carry it", async () => {
    const t = makeT();
    await seed(t);
    await expect(setExtra(t, "loose", true)).rejects.toThrow(/inside a Project Group/);
    await expect(setExtra(t, "kitparent", true)).rejects.toThrow(/inside a Project Group/);
  });

  test("no change writes nothing", async () => {
    const t = makeT();
    await seed(t);
    const res = await setExtra(t, "par", false);
    expect(res.changed).toBe(false);
    const log = await t.run(async (ctx) => (await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "au-par")).first()) !== null);
    expect(log).toBe(false);
  });

  test("another org cannot touch it, and nor can a role without manage_line_items", async () => {
    const t = makeT();
    await seed(t);
    await expect(setExtra(t, "par", true, { orgId: OTHER })).rejects.toThrow();
    await t.run(async (ctx) => { await ctx.db.insert("members", { id: "mv", organizationId: ORG, userId: "viewer", role: "viewer" }); });
    await expect(setExtra(t, "par", true, { sub: "viewer" })).rejects.toThrow();
    expect((await row(t, "par"))?.chargeAsExtra).toBeUndefined();
  });

  test("a line in another org is NOT FOUND for this org's caller", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", { versionId: "vx", lineageId: "x", id: "x", organizationId: OTHER, projectId: "px", description: "x", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false, groupId: "gx" } as never);
    });
    await expect(setExtra(t, "x", true)).rejects.toThrow(/deleted/);
  });

  test("patchNative cannot set the flag (it is server-owned money)", async () => {
    const t = makeT();
    await seed(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
      id: "par", orgId: ORG, set: { chargeAsExtra: true, notes: "hi" }, clear: [], actor: { userId: USER, userName: "Alice" }, auditId: "au-patch", now: NOW,
    } as never).catch(() => undefined);
    expect((await row(t, "par"))?.chargeAsExtra).toBeUndefined();
  });
});

describe("undoChargeAsExtraNative", () => {
  test("restores exactly, recalculates, and runs once", async () => {
    const t = makeT();
    await seed(t);
    await setExtra(t, "par", true);
    expect(await revenue(t)).toBe(1350);
    await undo(t, "par");
    expect((await row(t, "par"))?.chargeAsExtra).toBeUndefined();
    expect(await revenue(t)).toBe(1050);
    await expect(undo(t, "par")).rejects.toThrow(/already undone/i);
  });

  test("refuses another author", async () => {
    const t = makeT();
    await seed(t);
    await setExtra(t, "par", true);
    await expect(undo(t, "par", "user_2")).rejects.toThrow(/person who made/);
    expect((await row(t, "par"))?.chargeAsExtra).toBe(true);
  });

  test("refuses after a later edit moved the flag", async () => {
    const t = makeT();
    await seed(t);
    await setExtra(t, "par", true);
    await t.run(async (ctx) => {
      const par = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "par")).first();
      await ctx.db.patch(par!._id, { chargeAsExtra: undefined });
    });
    await expect(undo(t, "par")).rejects.toThrow(/changed since/);
  });

  test("refuses once the job's pricing has been locked", async () => {
    const t = makeT();
    await seed(t);
    await setExtra(t, "par", true);
    await t.run(async (ctx) => {
      const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first();
      await ctx.db.patch(p!._id, { pricingLocked: true });
    });
    await expect(undo(t, "par")).rejects.toThrow(/locked/i);
    expect((await row(t, "par"))?.chargeAsExtra).toBe(true);
  });

  test("refuses when the audit row also touched another field", async () => {
    const t = makeT();
    await seed(t);
    await setExtra(t, "par", true);
    await t.run(async (ctx) => {
      const log = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "au-par")).first();
      const d = log!.details as { fieldEdit: { before: Record<string, unknown>; after: Record<string, unknown> } };
      d.fieldEdit.before.lineTotal = 1;
      d.fieldEdit.after.lineTotal = 300;
      await ctx.db.patch(log!._id, { details: d });
    });
    await expect(undo(t, "par")).rejects.toThrow(/can't be undone/);
  });

  test("another org cannot read or undo it", async () => {
    const t = makeT();
    await seed(t);
    await setExtra(t, "par", true);
    await expect(undo(t, "par", USER, OTHER)).rejects.toThrow();
    expect((await row(t, "par"))?.chargeAsExtra).toBe(true);
  });
});

describe("groupExtra rule (the one predicate)", () => {
  test("an unpriced group's custom item bills without the flag; a priced group's needs it; a sub-hire never counts here", async () => {
    const { billsAsGroupExtra, canChargeAsExtra } = await import("./lib/groupExtra");
    expect(billsAsGroupExtra({ groupId: "g", isCustomItem: true }, false)).toBe(true);
    expect(billsAsGroupExtra({ groupId: "g", isCustomItem: true }, true)).toBe(false);
    expect(billsAsGroupExtra({ groupId: "g", chargeAsExtra: true }, true)).toBe(true);
    expect(billsAsGroupExtra({ groupId: "g", chargeAsExtra: true, subHireId: "s" }, true)).toBe(false);
    expect(billsAsGroupExtra({ groupId: "g", chargeAsExtra: true, isOptional: true }, true)).toBe(false);
    expect(billsAsGroupExtra({ chargeAsExtra: true }, true)).toBe(false);
    expect(billsAsGroupExtra({ groupId: "g", chargeAsExtra: "yes" as never }, true)).toBe(false);
    expect(canChargeAsExtra({ groupId: "g" })).toBe(true);
    expect(canChargeAsExtra({ groupId: "g", kitId: "k" })).toBe(false);
  });
});
