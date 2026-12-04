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
const DAY = 86_400_000;
const asUser = (orgId: string, sub = USER) => ({ subject: sub, orgId });

async function seed(t: T, opts: { mode?: "KIT_PRICE" | "ITEMIZED"; locked?: boolean; role?: string } = {}) {
  const mode = opts.mode ?? "KIT_PRICE";
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: opts.role ?? "manager" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: "manager" });
    await ctx.db.insert("projects", {
      id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", liveVersionId: "v-p1",
      rentalStartDate: NOW, rentalEndDate: NOW + DAY, pricingLocked: opts.locked ? true : undefined,
    });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u" });
    await ctx.db.insert("models", { id: "rated", organizationId: ORG, name: "Rated", dailyRate: 40 });
    await ctx.db.insert("models", { id: "unrated", organizationId: ORG, name: "Unrated" });
    const base = { versionId: "v-p1", organizationId: ORG, projectId: "p1", type: "EQUIPMENT", status: "CONFIRMED" };
    await ctx.db.insert("projectLineItems", {
      ...base, id: "kit", lineageId: "kit", description: "KIT-1 - Rack", kitId: "k1", quantity: 1, duration: 1, pricingType: "PER_DAY", isKitChild: false, pricingMode: mode,
      ...(mode === "KIT_PRICE" ? { unitPrice: 500, lineTotal: 500 } : { lineTotal: 100 }),
    } as never);
    const member = (id: string, modelId: string, price?: number) => ({
      ...base, id, lineageId: id, description: id, modelId, quantity: 2, duration: 1, pricingType: "PER_DAY", isKitChild: true, parentLineItemId: "kit",
      ...(price != null ? { unitPrice: price, lineTotal: price * 2 } : {}),
    });
    await ctx.db.insert("projectLineItems", member("a", "rated", mode === "ITEMIZED" ? 30 : undefined) as never);
    await ctx.db.insert("projectLineItems", member("b", "unrated", mode === "ITEMIZED" ? 20 : undefined) as never);
  });
}

const row = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const toggle = (t: T, to: "ITEMIZED" | "KIT_PRICE", over: Record<string, unknown> = {}, orgId = ORG, sub = USER) =>
  t.withIdentity(asUser(orgId, sub)).mutation(api.kitPricingWrites.setKitPricingModeNative, {
    id: "kit", orgId, to, actor: { userId: sub, userName: "Al" }, auditId: "au1", now: NOW, ...over,
  });
const undo = (t: T, sub = USER, over: Record<string, unknown> = {}) =>
  t.withIdentity(asUser(ORG, sub)).mutation(api.kitPricingWrites.undoKitPricingModeNative, {
    id: "kit", orgId: ORG, forwardAuditId: "au1", actor: { userId: sub, userName: "Al" }, auditId: "au2", now: NOW + 1, ...over,
  });

describe("setKitPricingModeNative", () => {
  test("KIT_PRICE -> ITEMIZED prices members from rates, leaves an unrated one blank, clears the kit price", async () => {
    const t = makeT();
    await seed(t);
    expect((await toggle(t, "ITEMIZED")).pricingMode).toBe("ITEMIZED");
    const a = await row(t, "a");
    expect(a?.unitPrice).toBe(80); // THE ITEMIZED member rule (kit add's): the date-blended charge, here 2 days at 40
    expect(a?.lineTotal).toBe(160);
    expect(a?.priceBreakdown).toBeDefined();
    const b = await row(t, "b");
    expect(b?.unitPrice).toBeUndefined();
    expect(b?.lineTotal).toBeUndefined();
    const kit = await row(t, "kit");
    expect(kit).toMatchObject({ pricingMode: "ITEMIZED", lineTotal: 160 });
    expect(kit?.unitPrice).toBeUndefined();
  });

  test("ITEMIZED -> KIT_PRICE: the kit price carries the members' total and member prices clear", async () => {
    const t = makeT();
    await seed(t, { mode: "ITEMIZED" });
    await toggle(t, "KIT_PRICE");
    const kit = await row(t, "kit");
    expect(kit).toMatchObject({ pricingMode: "KIT_PRICE", unitPrice: 100, lineTotal: 100 });
    expect((await row(t, "a"))?.unitPrice).toBeUndefined();
    expect((await row(t, "b"))?.lineTotal).toBeUndefined();
  });

  test("refuses the mode it already has, a locked job, a non-kit line, another org, and a viewer", async () => {
    const t = makeT();
    await seed(t);
    await expect(toggle(t, "KIT_PRICE")).rejects.toThrow(/already/);
    await expect(toggle(t, "ITEMIZED", { id: "a" })).rejects.toThrow(/Only a kit line/);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "mo", organizationId: OTHER, userId: USER, role: "manager" });
    });
    await expect(toggle(t, "ITEMIZED", {}, OTHER)).rejects.toThrow(/organization mismatch/);
    const locked = makeT();
    await seed(locked, { locked: true });
    await expect(toggle(locked, "ITEMIZED")).rejects.toThrow(/pricing is locked/);
    expect((await row(locked, "kit"))?.pricingMode).toBe("KIT_PRICE");
    const viewer = makeT();
    await seed(viewer, { role: "viewer" });
    await expect(toggle(viewer, "ITEMIZED")).rejects.toThrow();
  });
});

describe("undoKitPricingModeNative", () => {
  test("puts back exactly what the toggle changed; a second Undo is refused", async () => {
    const t = makeT();
    await seed(t);
    await toggle(t, "ITEMIZED");
    await undo(t);
    expect(await row(t, "kit")).toMatchObject({ pricingMode: "KIT_PRICE", unitPrice: 500, lineTotal: 500 });
    expect((await row(t, "a"))?.unitPrice).toBeUndefined();
    await expect(undo(t, USER, { auditId: "au3" })).rejects.toThrow(/already undone/i);
  });

  test("refuses after a later edit to a touched field, changing nothing", async () => {
    const t = makeT();
    await seed(t);
    await toggle(t, "ITEMIZED");
    await t.run(async (ctx) => {
      const a = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "a")).first();
      await ctx.db.patch(a!._id, { unitPrice: 99 });
    });
    await expect(undo(t)).rejects.toThrow(/changed since/);
    expect((await row(t, "kit"))?.pricingMode).toBe("ITEMIZED");
    expect((await row(t, "a"))?.unitPrice).toBe(99);
  });

  test("refuses another author, a locked job, and a forward row from another org's kit", async () => {
    const t = makeT();
    await seed(t);
    await toggle(t, "ITEMIZED");
    await expect(undo(t, "user_2")).rejects.toThrow(/Only the person/);
    await t.run(async (ctx) => {
      const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first();
      await ctx.db.patch(p!._id, { pricingLocked: true });
    });
    await expect(undo(t)).rejects.toThrow(/pricing is locked/);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "mo", organizationId: OTHER, userId: USER, role: "manager" });
    });
    await expect(t.withIdentity(asUser(OTHER)).mutation(api.kitPricingWrites.undoKitPricingModeNative, {
      id: "kit", orgId: OTHER, forwardAuditId: "au1", actor: { userId: USER, userName: "Al" }, auditId: "x", now: NOW,
    })).rejects.toThrow();
  });
});
