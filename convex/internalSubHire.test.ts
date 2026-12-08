// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { recalcProjectTotals } from "./lib/recalc";
import { regenerateSubHireLines } from "./lib/subHireLineGen";
import { recalcSubHireTotals } from "./lib/subHireTotals";

/** Task 6: a sub-hire item flagged Internal generates Internal lines (never billed); its order cost still counts. */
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
const ACTOR = { userId: USER, userName: "Al" };
const V = "v1";

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: "admin" });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false, liveVersionId: V, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: V, organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u" });
    await ctx.db.insert("suppliers", { id: "sup1", organizationId: ORG, name: "Acme Hire", isActive: true });
    await ctx.db.insert("models", { id: "mdl1", organizationId: ORG, name: "SL2" });
    const line = (id: string, extra: Record<string, unknown>) => ({
      id, organizationId: ORG, projectId: "p1", versionId: V, lineageId: id, description: id, status: "CONFIRMED", type: "EQUIPMENT",
      isKitChild: false, isOptional: false, quantity: 5, sortOrder: 0, modelId: "mdl1", ...extra,
    });
    await ctx.db.insert("projectLineItems", line("short", { internal: true }) as never);
    await ctx.db.insert("projectLineItems", line("billable", { unitPrice: 200, lineTotal: 200, quantity: 1, sortOrder: 1 }) as never);
  });
}

const c = (t: T) => t.withIdentity({ subject: USER, orgId: ORG });
const item = { modelId: "mdl1", description: "SL2", quantity: 2, unitCost: 40, unitCharge: 100, pricingType: "FLAT" as const, duration: 1, discount: 0 };
const cover = () => ({ orgId: ORG, lineItemId: "short", supplierId: "sup1", newOrderId: "ord1", itemId: "it1", ...item, trimLine: false, now: NOW, actor: ACTOR, auditId: "a1" });
const lines = (t: T) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_versionId", (q) => q.eq("versionId", V)).collect());
const subLines = async (t: T) => (await lines(t)).filter((l) => l.subHireId);
const project = (t: T) => t.run(async (ctx) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first());
const recalc = (t: T) => t.run(async (ctx) => { await recalcProjectTotals(ctx, "p1", ORG, null, NOW); });

describe("sub-hire items and Internal", () => {
  test("covering an internal line's shortfall creates an internal item and bills nothing", async () => {
    const t = makeT();
    await seed(t);
    await recalc(t);
    const before = (await project(t))!.subtotal;
    expect(before).toBe(200);

    await c(t).mutation(api.subHiresWrites.coverShortfallNative, cover());
    const items = await t.run(async (ctx) => ctx.db.query("subHireItems").collect());
    expect(items[0].internal).toBe(true);
    const generated = await subLines(t);
    expect(generated).toHaveLength(1);
    expect(generated[0].internal).toBe(true);
    expect(generated[0].lineTotal).toBeUndefined();

    // The order is real spend: once it leaves DRAFT its cost reaches the job, the subtotal does not move.
    await t.run(async (ctx) => {
      const h = await ctx.db.query("subHires").first();
      await ctx.db.patch(h!._id, { status: "CONFIRMED" });
    });
    await recalc(t);
    const p = await project(t);
    expect(p!.subtotal).toBe(before);
    expect(p!.subHireCostTotal).toBe(80);
  });

  test("covering a billable line's shortfall leaves the item unflagged", async () => {
    const t = makeT();
    await seed(t);
    await c(t).mutation(api.subHiresWrites.coverShortfallNative, { ...cover(), lineItemId: "billable", quantity: 1 });
    const items = await t.run(async (ctx) => ctx.db.query("subHireItems").collect());
    expect(items[0].internal).toBeUndefined();
    expect((await subLines(t))[0].internal).toBeUndefined();
  });

  test("regeneration after an order edit keeps the internal stamp", async () => {
    const t = makeT();
    await seed(t);
    await c(t).mutation(api.subHiresWrites.coverShortfallNative, cover());
    const edit = { itemId: "it1", orgId: ORG, ...item, quantity: 3, now: NOW + 1, actor: ACTOR, auditId: "e1" };
    await c(t).mutation(api.subHiresWrites.updateSubHireItemNative, edit); // internal omitted = keep
    expect((await subLines(t))[0]).toMatchObject({ internal: true, quantity: 3 });
    await c(t).mutation(api.subHiresWrites.updateSubHireItemNative, { ...edit, internal: false, auditId: "e2" });
    const items = await t.run(async (ctx) => ctx.db.query("subHireItems").collect());
    expect("internal" in items[0] && items[0].internal !== undefined).toBe(false);
    expect((await subLines(t))[0].internal).toBeUndefined();
  });

  test("mixed order: only the billable item reaches the wrapper total", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("subHires", { id: "sh1", organizationId: ORG, supplierId: "sup1", createdById: "u1", orderNumber: "SH-1", projectId: "p1", pricingMode: "ITEMIZED", status: "CONFIRMED" });
      await ctx.db.insert("subHireGroups", { id: "gAll", subHireId: "sh1", title: "All internal", quantity: 1, charge: 900, discount: 0, showOnQuote: true, showOnDocs: false, sortOrder: 0 });
      await ctx.db.insert("subHireGroups", { id: "gMix", subHireId: "sh1", title: "Mixed", quantity: 1, charge: 300, discount: 0, showOnQuote: true, showOnDocs: false, sortOrder: 1 });
      const it = (id: string, groupId: string | undefined, extra: Record<string, unknown>) => ({
        id, subHireId: "sh1", ...(groupId ? { groupId } : {}), description: id, quantity: 1, unitCost: 10, unitCharge: 100, discount: 0, duration: 1,
        pricingType: "FLAT" as const, showOnQuote: true, showOnDocs: false, sortOrder: 0, ...extra,
      });
      await ctx.db.insert("subHireItems", it("a1", "gAll", { internal: true }));
      await ctx.db.insert("subHireItems", it("m1", "gMix", { internal: true }));
      await ctx.db.insert("subHireItems", it("m2", "gMix", {}));
      await ctx.db.insert("subHireItems", it("s1", undefined, {}));
      await ctx.db.insert("subHireItems", it("s2", undefined, { internal: true }));
      await regenerateSubHireLines(ctx, "sh1", ORG, NOW);
      await recalcSubHireTotals(ctx, "sh1", ORG, NOW);
    });
    const ls = await subLines(t);
    const by = (k: string, v: string) => ls.find((l) => (l as Record<string, unknown>)[k] === v)!;
    expect(by("subHireGroupId", "gAll")).toMatchObject({ internal: true });
    expect(by("subHireGroupId", "gAll").lineTotal).toBe(0);
    expect(by("subHireGroupId", "gMix").internal).toBeUndefined();
    expect(by("subHireGroupId", "gMix").lineTotal).toBe(300);
    expect(by("subHireItemId", "s1")).toMatchObject({ lineTotal: 100 });
    expect(by("subHireItemId", "s2").internal).toBe(true);
    expect(by("subHireItemId", "s2").lineTotal).toBeUndefined();
    expect(by("subHireItemId", "m1").internal).toBe(true);
    expect(by("subHireItemId", "m2").internal).toBeUndefined();

    // Job revenue: the $200 line + group $300 + standalone $100; nothing from the internal rows.
    await recalc(t);
    expect((await project(t))!.subtotal).toBe(600);
    // The order's client charge excludes Internal; its cost counts everything (5 items x 10 = 50).
    const head = await t.run(async (ctx) => ctx.db.query("subHires").first());
    expect(head!.totalCharge).toBe(400);
    expect(head!.totalCost).toBe(50);
  });
});
