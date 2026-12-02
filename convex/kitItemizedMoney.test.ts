// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";

/**
 * MONEY CHECK. `recalcProjectTotals` excludes every `isKitChild` row from every revenue bucket, so the members of an
 * ITEMIZED kit bill ONLY through the kit's own parent line. Before the fix the parent was inserted with no `lineTotal`:
 * an ITEMIZED kit contributed $0 to the job total. The rule now: the parent's `lineTotal` is the members' sum (blank when
 * none is priced), derived and kept current by `convex/lib/kitItemized.ts` from kit add, member edit, resync and recalc.
 * Members are priced like any gear line: the date-blended day/week charge, guarded on the model having a rate.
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
const OTHER_ORG = "org_2";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const DAY = 86_400_000;
const asUser = { subject: USER, orgId: ORG };
const ACTOR = { userId: USER, userName: "Al" };

async function seed(t: T, opts: { locked?: boolean; days?: number } = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: "manager" });
    await ctx.db.insert("projects", {
      id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTING", isTemplate: false, liveVersionId: "v-p1",
      pricingLocked: opts.locked ? true : undefined,
      ...(opts.days ? { rentalStartDate: NOW, rentalEndDate: NOW + (opts.days - 1) * DAY } : {}),
      createdAt: NOW, updatedAt: NOW,
    });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    await ctx.db.insert("models", { id: "par", organizationId: ORG, name: "PAR", dailyRate: 40, createdAt: NOW, updatedAt: NOW });
    // 5/day, 20/week: a 10-day job is 1 week + 3 days = 35, but 2 weeks = 40 so 3 days at 5 = 15 -> 35 (weekly cap not hit).
    await ctx.db.insert("models", { id: "cable", organizationId: ORG, name: "Cable", dailyRate: 5, weeklyRate: 20, createdAt: NOW, updatedAt: NOW });
    // A legacy `defaultRentalPrice` with no rate must NOT price a member (the old code used it, at one day).
    await ctx.db.insert("models", { id: "bare", organizationId: ORG, name: "Unrated", defaultRentalPrice: 99, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Rack", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "par", assetTag: "A-1", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("assets", { id: "a2", organizationId: ORG, modelId: "bare", assetTag: "A-2", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("bulkAssets", { id: "b1", organizationId: ORG, modelId: "cable", assetTag: "B-1", totalQuantity: 20, availableQuantity: 20, isActive: true });
    await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", addedById: USER });
    await ctx.db.insert("kitSerializedItems", { id: "ks2", organizationId: ORG, kitId: "k1", assetId: "a2", addedById: USER });
    await ctx.db.insert("kitBulkItems", { id: "kb1", organizationId: ORG, kitId: "k1", bulkAssetId: "b1", quantity: 3, addedById: USER });
  });
}

const addKit = (t: T, pricingMode: "ITEMIZED" | "KIT_PRICE", over: Record<string, unknown> = {}) =>
  t.withIdentity(asUser).mutation(api.lineItemWrites.addKitNative, {
    id: "kl1", organizationId: ORG, projectId: "p1", kitId: "k1", pricingMode, kitLabel: "KIT-1 - Rack", emitActivity: false, actor: ACTOR, auditId: "log1", now: NOW, ...over,
  });
const line = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const project = (t: T) => t.run(async (ctx) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first());
const members = (t: T) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "kl1")).collect());
const member = async (t: T, modelId: string) => (await members(t)).find((m) => m.modelId === modelId)!;
const patch = (t: T, id: string, set: Record<string, unknown>, auditId: string) =>
  t.withIdentity(asUser).mutation(api.lineItemWrites.patchNative, { id, orgId: ORG, set: { ...set, updatedAt: NOW }, clear: [], entityName: "x", allowOverbook: false, actor: ACTOR, auditId, now: NOW });
const lockJob = (t: T) => t.run(async (ctx) => {
  const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first();
  await ctx.db.patch(p!._id, { pricingLocked: true });
});

// 1-day job: par x1 = 40, unrated x1 = blank, cable x3 = 3 x 5 = 15  ->  55
const ONE_DAY_TOTAL = 55;

describe("ITEMIZED kit money", () => {
  test("a KIT_PRICE kit bills its own price (control)", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "KIT_PRICE", { unitPrice: 500 });
    expect((await project(t))?.equipmentRevenue).toBe(500);
    expect((await members(t)).every((m) => m.lineTotal === undefined)).toBe(true);
  });

  test("an ITEMIZED kit bills its members' sum on the job total (it used to bill $0)", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    const parent = await line(t, "kl1");
    expect(parent).toMatchObject({ pricingMode: "ITEMIZED", lineTotal: ONE_DAY_TOTAL });
    expect(parent?.unitPrice).toBeUndefined();
    const rows = await members(t);
    expect(rows.map((m) => m.lineTotal).sort()).toEqual([15, 40, undefined].sort());
    // Member rows never bill on their own (every isKitChild is excluded from every bucket): the parent is the ONLY place.
    expect(rows.every((m) => m.isKitChild === true)).toBe(true);
    const p = await project(t);
    expect(p?.equipmentRevenue).toBe(ONE_DAY_TOTAL);
    expect(p?.subtotal).toBe(ONE_DAY_TOTAL);
  });

  test("members are priced date-blended like a gear line: a 10-day job is 1 week + 3 days, capped at the weekly rate", async () => {
    const t = makeT();
    await seed(t, { days: 10 });
    await addKit(t, "ITEMIZED");
    // par: 10 days x 40 = 400 (no weekly rate). cable: 1 week (20) + 3 days (15) = 35 per unit; the next week would be 20, so
    // 20 + 20 = 40 > 35, no cap. x3 = 105.
    const par = await member(t, "par");
    expect(par).toMatchObject({ unitPrice: 400, lineTotal: 400, duration: 1 });
    expect(JSON.parse(par.priceBreakdown!)).toMatchObject({ weeks: 0, days: 10, dailyRate: 40 });
    const cable = await member(t, "cable");
    expect(cable).toMatchObject({ unitPrice: 35, lineTotal: 105, quantity: 3 });
    expect(JSON.parse(cable.priceBreakdown!)).toMatchObject({ weeks: 1, days: 3, weeklyRate: 20, dailyRate: 5 });
    expect((await line(t, "kl1"))?.lineTotal).toBe(505);
    expect((await project(t))?.equipmentRevenue).toBe(505);
  });

  test("a member whose model has no rate stays blank: never a price-looking $0, never a breakdown, even with a legacy defaultRentalPrice", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    const bare = await member(t, "bare");
    expect(bare.unitPrice).toBeUndefined();
    expect(bare.lineTotal).toBeUndefined();
    expect(bare.priceBreakdown).toBeUndefined();
  });

  test("an ITEMIZED kit with no priced member carries a BLANK total, never $0", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      for (const id of ["ks1"]) { const r = await ctx.db.query("kitSerializedItems").withIndex("by_cuid", (q) => q.eq("id", id)).first(); await ctx.db.delete(r!._id); }
      const bi = await ctx.db.query("kitBulkItems").withIndex("by_cuid", (q) => q.eq("id", "kb1")).first();
      await ctx.db.delete(bi!._id);
    });
    await addKit(t, "ITEMIZED");
    const parent = await line(t, "kl1");
    expect(parent?.lineTotal).toBeUndefined();
    expect(parent?.unitPrice).toBeUndefined();
  });

  test("a member quantity edit keeps the carried total (and the job) in step", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    const cable = await member(t, "cable");
    await patch(t, cable.id, { quantity: 5 }, "log2");
    expect((await line(t, "kl1"))?.lineTotal).toBe(40 + 25);
    expect((await project(t))?.equipmentRevenue).toBe(65);
  });

  test("a member price edit keeps the carried total in step", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    await patch(t, (await member(t, "par")).id, { unitPrice: 60 }, "log2");
    expect((await line(t, "kl1"))?.lineTotal).toBe(ONE_DAY_TOTAL + 20);
    expect((await project(t))?.equipmentRevenue).toBe(ONE_DAY_TOTAL + 20);
  });

  test("editing the kit line itself never wipes the carried total", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    await patch(t, "kl1", { notes: "rack 2", quantity: 1 }, "log3");
    expect((await line(t, "kl1"))?.lineTotal).toBe(ONE_DAY_TOTAL);
    expect((await project(t))?.equipmentRevenue).toBe(ONE_DAY_TOTAL);
  });

  test("a bulk discount on the kit line cannot blank or discount the carried total", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    await t.withIdentity(asUser).mutation(api.lineItemWrites.patchManyNative, { ids: ["kl1"], orgId: ORG, patch: { discount: { mode: "$", value: 10 } }, actor: ACTOR, auditId: "log3b", now: NOW });
    expect((await line(t, "kl1"))?.lineTotal).toBe(ONE_DAY_TOTAL);
  });

  test("a resync that brings in a new member carries it, priced like the others", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", { id: "a3", organizationId: ORG, modelId: "par", assetTag: "A-3", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("kitSerializedItems", { id: "ks3", organizationId: ORG, kitId: "k1", assetId: "a3", addedById: USER });
    });
    const r = await t.withIdentity(asUser).mutation(api.lineItemWrites.resyncProjectKitsNative, { projectId: "p1", organizationId: ORG, actor: ACTOR, auditId: "log4", now: NOW });
    expect(r).toMatchObject({ childrenAdded: 1, unpricedChildrenAdded: 0 });
    expect((await line(t, "kl1"))?.lineTotal).toBe(ONE_DAY_TOTAL + 40);
    expect((await project(t))?.equipmentRevenue).toBe(ONE_DAY_TOTAL + 40);
  });

  test("a resync that rescales a kept bulk member moves the carried total", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    await t.run(async (ctx) => {
      const bi = await ctx.db.query("kitBulkItems").withIndex("by_cuid", (q) => q.eq("id", "kb1")).first();
      await ctx.db.patch(bi!._id, { quantity: 4 });
    });
    await t.withIdentity(asUser).mutation(api.lineItemWrites.resyncProjectKitsNative, { projectId: "p1", organizationId: ORG, actor: ACTOR, auditId: "log4", now: NOW });
    expect((await member(t, "cable"))).toMatchObject({ quantity: 4, lineTotal: 20 });
    expect((await line(t, "kl1"))?.lineTotal).toBe(60);
    expect((await project(t))?.equipmentRevenue).toBe(60);
  });

  test("a kit added before the rule (no carried total) is left exactly as it was by a no-change resync", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    await t.run(async (ctx) => {
      const parent = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "kl1")).first();
      await ctx.db.patch(parent!._id, { lineTotal: undefined });
    });
    await t.withIdentity(asUser).mutation(api.lineItemWrites.resyncProjectKitsNative, { projectId: "p1", organizationId: ORG, actor: ACTOR, auditId: "log5", now: NOW });
    expect((await line(t, "kl1"))?.lineTotal).toBeUndefined();
  });

  test("recalculating auto-priced lines after a date change re-prices the members and the carried total", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    await t.run(async (ctx) => {
      const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first();
      await ctx.db.patch(p!._id, { rentalStartDate: NOW, rentalEndDate: NOW + 2 * DAY }); // 3 days
    });
    await t.withIdentity(asUser).mutation(api.lineItemWrites.recalcAutoPricedLinesNative, { projectId: "p1", orgId: ORG, actor: ACTOR, auditId: "log8", now: NOW });
    // par 3 x 40 = 120, cable 3 x 5 = 15 per unit x 3 = 45
    expect((await line(t, "kl1"))?.lineTotal).toBe(165);
    expect((await project(t))?.equipmentRevenue).toBe(165);
  });

  test("a model from another org never prices a member", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("models", { id: "foreign", organizationId: OTHER_ORG, name: "Foreign", dailyRate: 1000, createdAt: NOW, updatedAt: NOW });
      const a = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a2")).first();
      await ctx.db.patch(a!._id, { modelId: "foreign" });
    });
    await addKit(t, "ITEMIZED");
    expect((await members(t)).find((m) => m.assetId === "a2")?.lineTotal).toBeUndefined();
    expect((await line(t, "kl1"))?.lineTotal).toBe(ONE_DAY_TOTAL);
  });

  test("another org cannot add this org's kit to a project", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => { await ctx.db.insert("members", { id: "m2", organizationId: OTHER_ORG, userId: "user_2", role: "manager" }); });
    await expect(
      t.withIdentity({ subject: "user_2", orgId: OTHER_ORG }).mutation(api.lineItemWrites.addKitNative, {
        id: "kl9", organizationId: OTHER_ORG, projectId: "p1", kitId: "k1", pricingMode: "ITEMIZED", kitLabel: "x", emitActivity: false, actor: { userId: "user_2", userName: "B" }, auditId: "lx", now: NOW,
      }),
    ).rejects.toThrow();
    expect((await project(t))?.equipmentRevenue ?? 0).toBe(0);
  });
});

describe("ITEMIZED kit money under the pricing lock", () => {
  test("a kit added while pricing is locked defaults to $0 like every other new line", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    await addKit(t, "ITEMIZED");
    expect((await project(t))?.equipmentRevenue ?? 0).toBe(0);
    expect((await line(t, "kl1"))?.lineTotal).toBe(0);
    expect((await members(t)).every((m) => m.lineTotal === undefined)).toBe(true);
  });

  test("on a locked job a member quantity edit, a resync and an edit of the kit line never move the kit's total or the job's", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    await lockJob(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", { id: "a3", organizationId: ORG, modelId: "par", assetTag: "A-3", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("kitSerializedItems", { id: "ks3", organizationId: ORG, kitId: "k1", assetId: "a3", addedById: USER });
    });
    await patch(t, (await member(t, "cable")).id, { quantity: 9 }, "log6");
    await t.withIdentity(asUser).mutation(api.lineItemWrites.resyncProjectKitsNative, { projectId: "p1", organizationId: ORG, actor: ACTOR, auditId: "log7", now: NOW });
    await patch(t, "kl1", { notes: "rack 2" }, "log7b");
    expect((await line(t, "kl1"))?.lineTotal).toBe(ONE_DAY_TOTAL);
    expect((await project(t))?.equipmentRevenue).toBe(ONE_DAY_TOTAL);
    // the resync's new member is structural (it lands) but unpriced, so nothing it carries could bill either
    expect((await members(t)).find((m) => m.assetId === "a3")?.lineTotal).toBeUndefined();
  });

  test("recalculating auto-priced lines on a locked job leaves the kit's carried total frozen", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    await lockJob(t);
    await t.run(async (ctx) => {
      const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first();
      await ctx.db.patch(p!._id, { rentalStartDate: NOW, rentalEndDate: NOW + 2 * DAY });
    });
    await t.withIdentity(asUser).mutation(api.lineItemWrites.recalcAutoPricedLinesNative, { projectId: "p1", orgId: ORG, actor: ACTOR, auditId: "log8", now: NOW });
    expect((await line(t, "kl1"))?.lineTotal).toBe(ONE_DAY_TOTAL);
  });

  test("a non-live version is exempt from the lock: its kit carries the total", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    await t.run(async (ctx) => {
      await ctx.db.insert("projectVersions", { id: "v2", organizationId: ORG, projectId: "p1", number: 2, contentState: "ready", createdAt: NOW, createdById: "u1" });
    });
    await addKit(t, "ITEMIZED", { versionId: "v2" });
    expect((await line(t, "kl1"))).toMatchObject({ versionId: "v2", lineTotal: ONE_DAY_TOTAL });
    expect(await members(t)).toHaveLength(3);
    // and the live totals did not move: only the live version bills
    expect((await project(t))?.equipmentRevenue ?? 0).toBe(0);
  });
});
