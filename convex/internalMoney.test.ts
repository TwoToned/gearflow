// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { recalcProjectTotals, loadTotalsBundle, computeTotals } from "./lib/recalc";
import { syncItemizedKitForLine } from "./lib/kitItemized";
import { buildFinanceLines } from "./lib/financeSnapshot";
import { canChargeAsExtra, billsAsGroupExtra } from "./lib/groupExtra";
import { computeGroupSuggestedPrice } from "./lib/suggestedPrice";

/**
 * Internal lines never reach money: totals, allocation, ITEMIZED kit totals. The predicate is
 * convex/lib/internalLine.ts; `loadTotalsBundle` hands `computeTotals` the BILLABLE subsets.
 */
const modules = import.meta.glob("./**/*.ts");
function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
type T = ReturnType<typeof makeT>;
const ORG = "org_1";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = { subject: USER, orgId: ORG };
const ACTOR = { userId: USER, userName: "Al" };

/** A $1,000 priced group (one $300 rated member), a $50 loose line, a $30 loose line, all in category "cat". */
async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: "manager" });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, liveVersionId: "v1", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u" });
    await ctx.db.insert("projectVersions", { id: "v2", organizationId: ORG, projectId: "p1", number: 2, contentState: "ready", createdAt: NOW, createdById: "u" });
    await ctx.db.insert("models", { id: "mod1", organizationId: ORG, name: "PAR", dailyRate: 100, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectCategories", { id: "cat", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "cat", name: "Audio", sortOrder: 0 });
    await ctx.db.insert("projectCategories", { id: "cat2", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "cat2", name: "Other", sortOrder: 1 });
    await ctx.db.insert("projectGroups", { id: "g", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "g", categoryId: "cat", title: "Package", price: 1000, quantity: 1, sortOrder: 0 });
    const line = (id: string, extra: Record<string, unknown>) => ({
      id, organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: id, description: id, status: "CONFIRMED", type: "EQUIPMENT",
      isKitChild: false, isOptional: false, quantity: 1, sortOrder: 0, modelId: "mod1", ...extra,
    });
    await ctx.db.insert("projectLineItems", line("par", { groupId: "g", categoryId: "cat", unitPrice: 300, lineTotal: 300 }) as never);
    await ctx.db.insert("projectLineItems", line("fifty", { categoryId: "cat2", unitPrice: 50, lineTotal: 50, sortOrder: 1 }) as never);
    await ctx.db.insert("projectLineItems", line("thirty", { categoryId: "cat2", unitPrice: 30, lineTotal: 30, sortOrder: 2 }) as never);
  });
}

const row = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const project = (t: T) => t.run(async (ctx) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first());
const recalc = (t: T) => t.run(async (ctx) => { await recalcProjectTotals(ctx, "p1", ORG, null, NOW); });
const flag = (t: T, table: "projectLineItems" | "projectGroups" | "projectCategories", id: string) =>
  t.run(async (ctx) => {
    const r = await ctx.db.query(table).withIndex("by_cuid", (q) => q.eq("id", id)).first();
    await ctx.db.patch(r!._id, { internal: true });
  });

describe("Internal lines and money", () => {
  test("control: nothing internal bills 1380", async () => {
    const t = makeT();
    await seed(t);
    await recalc(t);
    expect((await project(t))!.subtotal).toBe(1000 + 50 + 30);
  });

  test("an internal line adds nothing to subtotal", async () => {
    const t = makeT();
    await seed(t);
    await flag(t, "projectLineItems", "thirty");
    await recalc(t);
    expect((await project(t))!.subtotal).toBe(1050);
  });

  test("an internal group's bundle price is not billed", async () => {
    const t = makeT();
    await seed(t);
    await flag(t, "projectGroups", "g");
    await recalc(t);
    expect((await project(t))!.subtotal).toBe(80);
  });

  test("an internal category removes everything in it", async () => {
    const t = makeT();
    await seed(t);
    await flag(t, "projectCategories", "cat");
    await flag(t, "projectCategories", "cat2");
    await recalc(t);
    // cat holds the group + its member; cat2 holds both loose lines -> nothing left
    expect((await project(t))!.subtotal).toBe(0);
    const t2 = makeT();
    await seed(t2);
    await t2.run(async (ctx) => {
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "fifty")).first();
      await ctx.db.patch(l!._id, { categoryId: "cat" });
    });
    await flag(t2, "projectCategories", "cat");
    await recalc(t2);
    expect((await project(t2))!.subtotal).toBe(30);
  });

  test("internal line gets no allocated revenue and is not in the pool", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", {
        id: "par2", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "par2", description: "par2", status: "CONFIRMED", type: "EQUIPMENT",
        isKitChild: false, isOptional: false, quantity: 1, sortOrder: 1, modelId: "mod1", groupId: "g", categoryId: "cat", unitPrice: 300, lineTotal: 300,
      } as never);
    });
    await recalc(t);
    expect((await row(t, "par"))!.allocatedRevenue).toBe(500);
    // Stale allocation from before it became internal must be cleared / re-stamped.
    await flag(t, "projectLineItems", "par2");
    await recalc(t);
    const p2 = (await row(t, "par2"))!;
    expect(p2.allocatedRevenue ?? 0).toBe(0);
    expect(p2.allocationBasis).toBe("NO_REVENUE");
    expect((await row(t, "par"))!.allocatedRevenue).toBe(1000);
  });

  test("all-internal job totals to zero without NaN", async () => {
    const t = makeT();
    await seed(t);
    for (const id of ["par", "fifty", "thirty"]) await flag(t, "projectLineItems", id);
    await flag(t, "projectGroups", "g");
    await recalc(t);
    const p = (await project(t))!;
    expect(p.subtotal).toBe(0);
    expect(p.total).toBe(0);
    for (const id of ["par", "fifty", "thirty"]) {
      const l = (await row(t, id))!;
      expect(Number.isFinite(l.allocatedRevenue ?? 0)).toBe(true);
    }
  });

  test("loadTotalsBundle for a non-live version strips that version's internal rows", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectCategories", { id: "cat-v2", organizationId: ORG, projectId: "p1", versionId: "v2", lineageId: "catv2", name: "X", sortOrder: 0, internal: true });
      await ctx.db.insert("projectLineItems", {
        id: "v2-hidden", organizationId: ORG, projectId: "p1", versionId: "v2", lineageId: "v2-hidden", description: "h", status: "CONFIRMED", type: "EQUIPMENT",
        isKitChild: false, isOptional: false, quantity: 1, sortOrder: 0, categoryId: "cat-v2", unitPrice: 70, lineTotal: 70,
      } as never);
      await ctx.db.insert("projectLineItems", {
        id: "v2-shown", organizationId: ORG, projectId: "p1", versionId: "v2", lineageId: "v2-shown", description: "s", status: "CONFIRMED", type: "EQUIPMENT",
        isKitChild: false, isOptional: false, quantity: 1, sortOrder: 1, unitPrice: 20, lineTotal: 20,
      } as never);
    });
    await t.run(async (ctx) => {
      const b = (await loadTotalsBundle(ctx, "p1", ORG, null, "v2"))!;
      expect(b.projectLines.map((l) => l.id)).toEqual(["v2-shown"]);
      expect(b.allLines.map((l) => l.id).sort()).toEqual(["v2-hidden", "v2-shown"]);
      expect(b.internal.internalLineIds.has("v2-hidden")).toBe(true);
      expect(computeTotals(b).subtotal).toBe(20);
    });
  });

  test("internal itemized kit stays blank through a member resync", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("models", { id: "cable", organizationId: ORG, name: "Cable", dailyRate: 5, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Rack", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("bulkAssets", { id: "b1", organizationId: ORG, modelId: "cable", assetTag: "B-1", totalQuantity: 20, availableQuantity: 20, isActive: true });
      await ctx.db.insert("kitBulkItems", { id: "kb1", organizationId: ORG, kitId: "k1", bulkAssetId: "b1", quantity: 3, addedById: USER });
    });
    await t.withIdentity(asUser).mutation(api.lineItemWrites.addKitNative, {
      id: "kl1", organizationId: ORG, projectId: "p1", kitId: "k1", pricingMode: "ITEMIZED", kitLabel: "KIT-1 - Rack", emitActivity: false, actor: ACTOR, auditId: "log1", now: NOW,
    });
    await recalc(t);
    expect((await row(t, "kl1"))!.lineTotal).toBe(15);
    const before = (await project(t))!.subtotal as number;
    expect(before).toBe(1095);

    await flag(t, "projectLineItems", "kl1");
    await t.run(async (ctx) => { await syncItemizedKitForLine(ctx, "kl1", ORG, NOW); });
    expect((await row(t, "kl1"))!.lineTotal).toBeUndefined();
    await recalc(t);
    expect((await project(t))!.subtotal).toBe(1080);

    // Internal via its category too: back off the own flag, put the kit in an internal category.
    await t.run(async (ctx) => {
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "kl1")).first();
      await ctx.db.patch(l!._id, { internal: undefined, categoryId: "cat2", lineTotal: 15 });
    });
    await flag(t, "projectCategories", "cat2");
    await t.run(async (ctx) => { await syncItemizedKitForLine(ctx, "kl1", ORG, NOW); });
    expect((await row(t, "kl1"))!.lineTotal).toBeUndefined();
  });

  test("buildFinanceLines omits internal line, group and category", async () => {
    const t = makeT();
    await seed(t);
    await flag(t, "projectLineItems", "thirty");
    await flag(t, "projectGroups", "g");
    await recalc(t);
    const lines = await t.run((ctx) => buildFinanceLines(ctx, "p1", ORG));
    const ids = lines.map((l) => l.sourceLineItemId);
    expect(ids).toEqual(["fifty"]);
    expect(lines.reduce((n, l) => n + l.lineTotal, 0)).toBe((await project(t))!.subtotal);

    const t2 = makeT();
    await seed(t2);
    await flag(t2, "projectCategories", "cat2");
    await recalc(t2);
    const lines2 = await t2.run((ctx) => buildFinanceLines(ctx, "p1", ORG));
    expect(lines2.map((l) => l.sourceLineItemId)).toEqual(["g"]);
    expect(lines2.reduce((n, l) => n + l.lineTotal, 0)).toBe((await project(t2))!.subtotal);
  });

  test("an internal category never becomes a CATEGORY rollup line", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      const c = await ctx.db.query("projectCategories").withIndex("by_cuid", (q) => q.eq("id", "cat2")).first();
      await ctx.db.patch(c!._id, { pricingDisplay: "ROLLUP", internal: true });
      const c1 = await ctx.db.query("projectCategories").withIndex("by_cuid", (q) => q.eq("id", "cat")).first();
      await ctx.db.patch(c1!._id, { pricingDisplay: "ROLLUP" });
    });
    await recalc(t);
    const lines = await t.run((ctx) => buildFinanceLines(ctx, "p1", ORG));
    expect(lines.map((l) => [l.sourceType, l.sourceLineItemId])).toEqual([["CATEGORY", "cat"]]);
    expect(lines[0].lineTotal).toBe(1000);
  });

  test("readiness ignores a pricedUnderLock line once it is internal", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "thirty")).first();
      await ctx.db.patch(l!._id, { pricedUnderLock: true });
      const g = await ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", "g")).first();
      await ctx.db.patch(g!._id, { pricedUnderLock: true });
    });
    const read = () => t.withIdentity(asUser).query(api.projectReadiness.forProject, { orgId: ORG, projectId: "p1", now: NOW });
    expect((await read()).pricing.unpricedCount).toBe(2);
    await flag(t, "projectLineItems", "thirty");
    expect((await read()).pricing.unpricedCount).toBe(1);
    await flag(t, "projectCategories", "cat");
    expect((await read()).pricing.unpricedCount).toBe(0);
  });

  test("compareVersions counts internal lines without diffing their money", async () => {
    const t = makeT();
    await seed(t);
    await flag(t, "projectLineItems", "thirty");
    const r = await t.withIdentity(asUser).query(api.versionsRead.compareVersions, {
      organizationId: ORG, projectId: "p1", a: { kind: "version", versionId: "v1" }, b: { kind: "version", versionId: "v2" },
    } as never);
    expect(r.internalLineCount).toEqual({ a: 1, b: 0 });
    const text = JSON.stringify(r.rows);
    expect(text).not.toContain('"thirty"');
    expect(text).toContain("fifty");
  });

  test("an internal line never bills as a group extra", () => {
    const extra = { groupId: "g", chargeAsExtra: true, isCustomItem: true } as const;
    expect(canChargeAsExtra(extra)).toBe(true);
    expect(billsAsGroupExtra(extra, true)).toBe(true);
    expect(canChargeAsExtra({ ...extra, internal: true })).toBe(false);
    expect(billsAsGroupExtra({ ...extra, internal: true }, false)).toBe(false);
    expect(canChargeAsExtra(extra, { internal: true })).toBe(false);
    expect(billsAsGroupExtra(extra, false, { internal: true })).toBe(false);
  });

  test("an internal member adds nothing to the group's suggestedPrice", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", {
        id: "par2", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "par2", description: "par2", status: "CONFIRMED", type: "EQUIPMENT",
        isKitChild: false, isOptional: false, quantity: 1, sortOrder: 1, modelId: "mod1", groupId: "g", categoryId: "cat", unitPrice: 300, lineTotal: 300,
      } as never);
    });
    const suggest = () => t.run((ctx) => computeGroupSuggestedPrice(ctx, { projectId: "p1", groupId: "g", orgId: ORG }));
    expect(await suggest()).toBe(200);
    await flag(t, "projectLineItems", "par2");
    expect(await suggest()).toBe(100);
  });

  test("zeroPricedGroups skips internal groups and lines", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      const g = await ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", "g")).first();
      await ctx.db.patch(g!._id, { price: 0 });
      const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first();
      await ctx.db.patch(p!._id, { status: "CONFIRMED" });
    });
    const run = () => t.withIdentity({ subject: "gearflow-service", svc: true } as never).query(api.roi.zeroPricedGroups, { orgId: ORG, statuses: ["CONFIRMED"] });
    expect((await run()).rows.map((r) => r.groupId)).toEqual(["g"]);
    await flag(t, "projectLineItems", "par");
    expect((await run()).rows).toEqual([]);
    await t.run(async (ctx) => {
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "par")).first();
      await ctx.db.patch(l!._id, { internal: undefined });
    });
    await flag(t, "projectGroups", "g");
    expect((await run()).rows).toEqual([]);
  });
});
