// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";

/**
 * MONEY CHECK (BK-E3). `recalcProjectTotals` excludes every `isKitChild` row from every revenue bucket, so the
 * members of an ITEMIZED kit bill ONLY through the kit's own parent line. Before this lane the parent was inserted
 * with no `lineTotal`: an ITEMIZED kit contributed $0 to the job total. The rule now: the parent's `lineTotal` is the
 * members' sum, derived and kept current by `convex/lib/kitItemized.ts` from add, toggle, resync and member edit.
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

async function seed(t: T, opts: { locked?: boolean } = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: "manager" });
    await ctx.db.insert("projects", {
      id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, liveVersionId: "v-p1",
      pricingLocked: opts.locked ? true : undefined, createdAt: NOW, updatedAt: NOW,
    });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    await ctx.db.insert("models", { id: "par", organizationId: ORG, name: "PAR", dailyRate: 40, defaultRentalPrice: 40, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("models", { id: "cable", organizationId: ORG, name: "Cable", dailyRate: 5, defaultRentalPrice: 5, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("models", { id: "bare", organizationId: ORG, name: "Unrated", createdAt: NOW, updatedAt: NOW });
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

// par x1 = 40, bare x1 = blank, cable x3 = 15  ->  55
const MEMBERS_TOTAL = 55;

describe("ITEMIZED kit money", () => {
  test("a KIT_PRICE kit bills its own price (control)", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "KIT_PRICE", { unitPrice: 500 });
    expect((await project(t))?.equipmentRevenue).toBe(500);
  });

  test("an ITEMIZED kit bills its members' sum on the job total (it used to bill $0)", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    const parent = await line(t, "kl1");
    expect(parent).toMatchObject({ pricingMode: "ITEMIZED", lineTotal: MEMBERS_TOTAL });
    expect(parent?.unitPrice).toBeUndefined();
    const rows = await members(t);
    expect(rows.map((m) => m.lineTotal).sort()).toEqual([15, 40, undefined].sort());
    // Member rows never bill on their own (every isKitChild is excluded from every bucket): the parent is the ONLY place.
    expect(rows.every((m) => m.isKitChild === true)).toBe(true);
    const p = await project(t);
    expect(p?.equipmentRevenue).toBe(MEMBERS_TOTAL);
    expect(p?.subtotal).toBe(MEMBERS_TOTAL);
  });

  test("the toggle and kit add agree: KIT_PRICE -> ITEMIZED lands on the same total as adding it ITEMIZED", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "KIT_PRICE", { unitPrice: 500 });
    await t.withIdentity(asUser).mutation(api.kitPricingWrites.setKitPricingModeNative, { id: "kl1", orgId: ORG, to: "ITEMIZED", actor: ACTOR, auditId: "au1", now: NOW });
    expect((await line(t, "kl1"))?.lineTotal).toBe(MEMBERS_TOTAL);
    expect((await project(t))?.equipmentRevenue).toBe(MEMBERS_TOTAL);
  });

  test("a member edit keeps the carried total (and the job) in step", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    const par = (await members(t)).find((m) => m.modelId === "par");
    await t.withIdentity(asUser).mutation(api.lineItemWrites.patchNative, {
      id: par!.id, orgId: ORG, set: { unitPrice: 60, updatedAt: NOW }, clear: [], entityName: "PAR", allowOverbook: false, actor: ACTOR, auditId: "log2", now: NOW,
    });
    expect((await line(t, "kl1"))?.lineTotal).toBe(MEMBERS_TOTAL + 20);
    expect((await project(t))?.equipmentRevenue).toBe(MEMBERS_TOTAL + 20);
  });

  test("editing the kit line itself never wipes the carried total", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    await t.withIdentity(asUser).mutation(api.lineItemWrites.patchNative, {
      id: "kl1", orgId: ORG, set: { notes: "rack 2", quantity: 1, updatedAt: NOW }, clear: [], entityName: "Kit", allowOverbook: false, actor: ACTOR, auditId: "log3", now: NOW,
    });
    expect((await line(t, "kl1"))?.lineTotal).toBe(MEMBERS_TOTAL);
    expect((await project(t))?.equipmentRevenue).toBe(MEMBERS_TOTAL);
  });

  test("a resync that brings in a new member carries it", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", { id: "a3", organizationId: ORG, modelId: "par", assetTag: "A-3", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("kitSerializedItems", { id: "ks3", organizationId: ORG, kitId: "k1", assetId: "a3", addedById: USER });
    });
    await t.withIdentity(asUser).mutation(api.lineItemWrites.resyncProjectKitsNative, { projectId: "p1", organizationId: ORG, lineItemId: "kl1", actor: ACTOR, auditId: "log4", now: NOW });
    expect((await line(t, "kl1"))?.lineTotal).toBe(MEMBERS_TOTAL + 40);
    expect((await project(t))?.equipmentRevenue).toBe(MEMBERS_TOTAL + 40);
  });

  test("on a pricing-locked job a member quantity edit and a resync never move the kit's total or the job total", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, "ITEMIZED");
    await t.run(async (ctx) => {
      const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first();
      await ctx.db.patch(p!._id, { pricingLocked: true });
      await ctx.db.insert("assets", { id: "a3", organizationId: ORG, modelId: "par", assetTag: "A-3", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("kitSerializedItems", { id: "ks3", organizationId: ORG, kitId: "k1", assetId: "a3", addedById: USER });
    });
    const cable = (await members(t)).find((m) => m.modelId === "cable");
    await t.withIdentity(asUser).mutation(api.lineItemWrites.patchNative, {
      id: cable!.id, orgId: ORG, set: { quantity: 9, updatedAt: NOW }, clear: [], entityName: "Cable", allowOverbook: false, actor: ACTOR, auditId: "log6", now: NOW,
    });
    await t.withIdentity(asUser).mutation(api.lineItemWrites.resyncProjectKitsNative, { projectId: "p1", organizationId: ORG, lineItemId: "kl1", actor: ACTOR, auditId: "log7", now: NOW });
    expect((await line(t, "kl1"))?.lineTotal).toBe(MEMBERS_TOTAL);
    expect((await project(t))?.equipmentRevenue).toBe(MEMBERS_TOTAL);
  });

  test("a kit added while pricing is locked defaults to $0 like every other new line", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    await addKit(t, "ITEMIZED");
    expect((await project(t))?.equipmentRevenue ?? 0).toBe(0);
    expect((await members(t)).every((m) => m.lineTotal === undefined)).toBe(true);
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
});
