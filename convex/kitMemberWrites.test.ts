// @vitest-environment node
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
const OTHER = "org_2";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = (orgId = ORG, sub = USER) => ({ subject: sub, orgId });
const ACTOR = { userId: USER, userName: "Al" };

async function seed(t: T, opts: { role?: string; locked?: boolean; mode?: "ITEMIZED" | "KIT_PRICE" } = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: opts.role ?? "manager" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: "manager" });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", liveVersionId: "v-p1", pricingLocked: opts.locked ? true : undefined });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u" });
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Rack", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("kitBulkItems", { id: "kb1", organizationId: ORG, kitId: "k1", bulkAssetId: "b1", quantity: 6, addedById: USER });
    const base = { versionId: "v-p1", organizationId: ORG, projectId: "p1", type: "EQUIPMENT", status: "CONFIRMED" };
    await ctx.db.insert("projectLineItems", {
      ...base, id: "kit", lineageId: "kit", description: "KIT-1 - Rack", kitId: "k1", quantity: 1, duration: 1, pricingType: "PER_DAY", isKitChild: false,
      pricingMode: opts.mode ?? "ITEMIZED", lineTotal: opts.mode === "KIT_PRICE" ? 500 : 130, ...(opts.mode === "KIT_PRICE" ? { unitPrice: 500 } : {}),
    } as never);
    await ctx.db.insert("projectLineItems", {
      ...base, id: "bulk", lineageId: "bulk", description: "3x Cable", modelId: "cable", bulkAssetId: "b1", quantity: 3, duration: 1, pricingType: "PER_DAY",
      isKitChild: true, parentLineItemId: "kit", unitPrice: 10, lineTotal: 30,
    } as never);
    await ctx.db.insert("projectLineItems", {
      ...base, id: "ser", lineageId: "ser", description: "PAR", modelId: "par", assetId: "a1", quantity: 1, duration: 1, pricingType: "PER_DAY",
      isKitChild: true, parentLineItemId: "kit", unitPrice: 100, lineTotal: 100,
    } as never);
    await ctx.db.insert("projectLineItemUnits", { id: "ub", organizationId: ORG, lineItemId: "bulk", ordinal: 0, bulkAssetId: "b1", quantity: 3 });
    await ctx.db.insert("projectLineItemUnits", { id: "us", organizationId: ORG, lineItemId: "ser", ordinal: 0, assetId: "a1" });
  });
}

const row = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const project = (t: T) => t.run(async (ctx) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first());
const unit = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectLineItemUnits").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const setQty = (t: T, quantity: number, over: Record<string, unknown> = {}, orgId = ORG, sub = USER) =>
  t.withIdentity(asUser(orgId, sub)).mutation(api.kitMemberWrites.setKitMemberQuantityNative, {
    id: "bulk", orgId, quantity, actor: { userId: sub, userName: "Al" }, auditId: "au1", now: NOW, ...over,
  });
const remove = (t: T, id = "bulk", over: Record<string, unknown> = {}) =>
  t.withIdentity(asUser()).mutation(api.kitMemberWrites.removeKitMemberNative, { id, orgId: ORG, actor: ACTOR, auditId: "au1", now: NOW, ...over });
const undo = (t: T, id = "bulk", sub = USER, over: Record<string, unknown> = {}) =>
  t.withIdentity(asUser(ORG, sub)).mutation(api.kitMemberWrites.undoKitMemberChangeNative, {
    id, orgId: ORG, forwardAuditId: "au1", actor: { userId: sub, userName: "Al" }, auditId: "au2", now: NOW + 1, ...over,
  });

describe("setKitMemberQuantityNative", () => {
  test("changes a bulk member on this job: line, unit, the kit's carried total and the job total follow", async () => {
    const t = makeT();
    await seed(t);
    await setQty(t, 5);
    expect(await row(t, "bulk")).toMatchObject({ quantity: 5, description: "5x Cable", lineTotal: 50 });
    expect((await unit(t, "ub"))?.quantity).toBe(5);
    expect((await row(t, "kit"))?.lineTotal).toBe(150);
    expect((await project(t))?.equipmentRevenue).toBe(150);
  });

  test("refuses a serialised member, zero, above the kit's own quantity, no change, a started member, another org, a viewer", async () => {
    const t = makeT();
    await seed(t);
    await expect(setQty(t, 2, { id: "ser" })).rejects.toThrow(/one unit/);
    await expect(setQty(t, 0)).rejects.toThrow(/at least 1/);
    await expect(setQty(t, 7)).rejects.toThrow(/kit holds 6/);
    await expect(setQty(t, 3)).rejects.toThrow(/already the quantity/);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "mo", organizationId: OTHER, userId: USER, role: "manager" });
    });
    await expect(setQty(t, 4, {}, OTHER)).rejects.toThrow(/organization mismatch/);
    const prepped = makeT();
    await seed(prepped);
    await prepped.run(async (ctx) => {
      const u = await ctx.db.query("projectLineItemUnits").withIndex("by_cuid", (q) => q.eq("id", "ub")).first();
      await ctx.db.patch(u!._id, { prepStatus: "PACKED" });
    });
    await expect(setQty(prepped, 4)).rejects.toThrow(/already been picked, prepped or sent out/);
    const viewer = makeT();
    await seed(viewer, { role: "viewer" });
    await expect(setQty(viewer, 4)).rejects.toThrow();
  });

  test("on a pricing-locked job the quantity moves but the kit and job totals stay frozen", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    await setQty(t, 5);
    expect((await row(t, "bulk"))?.quantity).toBe(5);
    expect((await row(t, "kit"))?.lineTotal).toBe(130);
  });

  test("Undo puts back exactly what changed; once; refuses after a later edit, another author or a started member", async () => {
    const t = makeT();
    await seed(t);
    await setQty(t, 5);
    await expect(undo(t, "bulk", "user_2")).rejects.toThrow(/Only the person/);
    await undo(t);
    expect(await row(t, "bulk")).toMatchObject({ quantity: 3, description: "3x Cable", lineTotal: 30 });
    expect((await unit(t, "ub"))?.quantity).toBe(3);
    expect((await row(t, "kit"))?.lineTotal).toBe(130);
    await expect(undo(t, "bulk", USER, { auditId: "au3" })).rejects.toThrow(/already undone/i);

    const later = makeT();
    await seed(later);
    await setQty(later, 5);
    await later.run(async (ctx) => {
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "bulk")).first();
      await ctx.db.patch(l!._id, { quantity: 4 });
    });
    await expect(undo(later)).rejects.toThrow(/changed since/);
    await later.run(async (ctx) => {
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "bulk")).first();
      await ctx.db.patch(l!._id, { quantity: 5 });
      const u = await ctx.db.query("projectLineItemUnits").withIndex("by_cuid", (q) => q.eq("id", "ub")).first();
      await ctx.db.patch(u!._id, { status: "CHECKED_OUT" });
    });
    await expect(undo(later)).rejects.toThrow(/already been picked, prepped or sent out/);
  });
});

describe("removeKitMemberNative", () => {
  test("takes a member off this job (line + unit), the kit stays, the carried total and job follow", async () => {
    const t = makeT();
    await seed(t);
    await remove(t, "ser");
    expect(await row(t, "ser")).toBeNull();
    expect(await unit(t, "us")).toBeNull();
    expect(await row(t, "kit")).toMatchObject({ kitId: "k1" });
    expect((await row(t, "kit"))?.lineTotal).toBe(30);
    expect((await project(t))?.equipmentRevenue).toBe(30);
  });

  test("a KIT_PRICE kit keeps its one price when a member goes", async () => {
    const t = makeT();
    await seed(t, { mode: "KIT_PRICE" });
    await remove(t, "ser");
    expect((await project(t))?.equipmentRevenue).toBe(500);
  });

  test("refuses a started member, a non-member, another org", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "ser")).first();
      await ctx.db.patch(l!._id, { status: "CHECKED_OUT" });
    });
    await expect(remove(t, "ser")).rejects.toThrow(/already been picked, prepped or sent out/);
    await expect(remove(t, "kit")).rejects.toThrow(/Only a kit member/);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "mo", organizationId: OTHER, userId: USER, role: "manager" });
    });
    await expect(t.withIdentity(asUser(OTHER)).mutation(api.kitMemberWrites.removeKitMemberNative, { id: "bulk", orgId: OTHER, actor: ACTOR, auditId: "x", now: NOW })).rejects.toThrow();
  });

  test("Undo re-creates the member and its unit exactly; refuses once its unit is claimed by another line", async () => {
    const t = makeT();
    await seed(t);
    await remove(t, "ser");
    await undo(t, "ser");
    expect(await row(t, "ser")).toMatchObject({ assetId: "a1", unitPrice: 100, lineTotal: 100, parentLineItemId: "kit" });
    expect((await unit(t, "us"))?.assetId).toBe("a1");
    expect((await row(t, "kit"))?.lineTotal).toBe(130);
    await expect(undo(t, "ser", USER, { auditId: "au3" })).rejects.toThrow(/already undone/i);

    const claimed = makeT();
    await seed(claimed);
    await remove(claimed, "ser");
    await claimed.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", {
        versionId: "v-p1", organizationId: ORG, projectId: "p1", type: "EQUIPMENT", status: "CONFIRMED", id: "loose", lineageId: "loose", description: "PAR", modelId: "par", assetId: "a1", quantity: 1,
      } as never);
    });
    await expect(undo(claimed, "ser")).rejects.toThrow(/changed since/);
    expect(await row(claimed, "ser")).toBeNull();
  });
});
