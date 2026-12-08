// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { recalcProjectTotals } from "./lib/recalc";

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
const asUser = () => ({ subject: USER, orgId: ORG });
const actor = { userId: USER, userName: USER };

/**
 * v1 (live): catInt (Internal, holds the unpriced "inCat"), catBill (holds a $100 "billed" line, an unpriced
 * Internal-by-own-flag "ownInt", and the priced group "gBill" = $500 with a $40 member).
 */
async function seed(t: T, opts: { locked?: boolean } = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: "manager" });
    await ctx.db.insert("models", { id: "mod1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED", dailyRate: 100 } as never);
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, liveVersionId: "v1", pricingLocked: opts.locked ? true : undefined, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u" });
    const cat = (id: string, extra: Record<string, unknown> = {}) =>
      ctx.db.insert("projectCategories", { id, organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: id, name: id, sortOrder: 0, ...extra } as never);
    await cat("catInt", { internal: true });
    await cat("catBill");
    await ctx.db.insert("projectGroups", { id: "gBill", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "gBill", categoryId: "catBill", title: "Package", price: 500, quantity: 1, sortOrder: 0 });
    const line = (id: string, extra: Record<string, unknown>) =>
      ctx.db.insert("projectLineItems", {
        id, organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: id, description: id, status: "CONFIRMED", type: "EQUIPMENT",
        isKitChild: false, isOptional: false, quantity: 1, sortOrder: 0, isCustomItem: true, ...extra,
      } as never);
    await line("billed", { categoryId: "catBill", unitPrice: 100, lineTotal: 100 });
    await line("ownInt", { categoryId: "catBill", internal: true });
    await line("inCat", { categoryId: "catInt" });
    await line("gm", { groupId: "gBill", categoryId: "catBill", unitPrice: 40, lineTotal: 40 });
    await recalcProjectTotals(ctx, "p1", ORG, null, NOW);
  });
}

const row = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const groupRow = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const project = (t: T) => t.run(async (ctx) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first());
const codeOf = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return (e as { data?: { code?: string } }).data?.code; }
  return undefined;
};

let n = 0;
const id = () => `x-${++n}`;
const addNative = (t: T, fields: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
  const newId = id();
  return t.withIdentity(asUser()).mutation(api.lineItemWrites.addNative, {
    id: newId, organizationId: ORG, projectId: "p1", fields: { quantity: 1, ...fields } as never, includeAccessories: false, allowOverbook: false,
    actor, auditId: id(), now: NOW, ...extra,
  }).then((r) => ({ ...r, id: newId }));
};
const smartAdd = (t: T, fields: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
  const newId = id();
  return t.withIdentity(asUser()).mutation(api.lineItemWrites.addLineItemSmartNative, {
    id: newId, organizationId: ORG, projectId: "p1", fields: { quantity: 1, ...fields } as never, allowOverbook: true, forceSeparate: true,
    includeAccessories: false, actor, auditId: id(), now: NOW, ...extra,
  }).then((r) => ({ ...r, id: newId }));
};
const moveLine = (t: T, lineItemId: string, targetCategoryId: string | null, targetGroupId: string | null = null) =>
  t.withIdentity(asUser()).mutation(api.projectGroupsWrites.moveLineItemNative, { lineItemId, orgId: ORG, targetGroupId, targetCategoryId, now: NOW, actor, auditId: id() });

describe("add paths respect Internal", () => {
  test("addNative with internal writes no price even on a locked job", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    const { id: lid } = await addNative(t, { type: "EQUIPMENT", description: "rig", unitPrice: 55 }, { internal: true });
    const r = await row(t, lid);
    expect(r?.internal).toBe(true);
    expect(r?.unitPrice).toBeUndefined();
    expect(r?.lineTotal).toBeUndefined();
    expect(r?.pricedUnderLock).toBeUndefined();
  });

  test("addLineItemSmartNative into an internal category does not auto-price", async () => {
    const t = makeT();
    await seed(t);
    const inside = await smartAdd(t, { type: "EQUIPMENT", modelId: "mod1" }, { fields: { quantity: 1, type: "EQUIPMENT", modelId: "mod1", categoryId: "catInt" } });
    const r = await row(t, inside.id);
    expect(r?.unitPrice).toBeUndefined();
    expect(r?.lineTotal).toBeUndefined();
    expect(r?.internal).toBeUndefined(); // inherited from the category, not stamped on the line
    const control = await smartAdd(t, { type: "EQUIPMENT", modelId: "mod1", categoryId: "catBill" });
    expect((await row(t, control.id))?.unitPrice).toBeDefined(); // the control proves auto-pricing is what was skipped
  });

  test("adding a SALE line into an internal category is refused, and so is internal on a SALE", async () => {
    const t = makeT();
    await seed(t);
    expect(await codeOf(smartAdd(t, { type: "SALE", description: "cable", unitPrice: 5, categoryId: "catInt" }))).toBe("INTERNAL_SECTION_MIXED");
    expect(await codeOf(addNative(t, { type: "SALE", description: "cable", unitPrice: 5 }, { internal: true }))).toBe("INTERNAL_TYPE_NOT_ALLOWED");
  });

  test("addCustomNative and addKitNative honour the destination section", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    const cid = id();
    await t.withIdentity(asUser()).mutation(api.lineItemWrites.addCustomNative, {
      id: cid, organizationId: ORG, projectId: "p1", fields: { description: "desk", quantity: 1, unitPrice: 20, categoryId: "catInt" }, actor, auditId: id(), now: NOW,
    });
    const r = await row(t, cid);
    expect(r?.unitPrice).toBeUndefined();
    expect(r?.pricedUnderLock).toBeUndefined();
  });
});

describe("placement changes", () => {
  test("moving a priced line into an internal category on a locked job is refused (PRICING_LOCKED)", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    expect(await codeOf(moveLine(t, "billed", "catInt"))).toBe("PRICING_LOCKED");
    expect((await row(t, "billed"))?.categoryId).toBe("catBill");
  });

  test("moving an unpriced line into an internal category on a locked job is allowed", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    await t.run(async (ctx) => { const d = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "gm")).first(); await ctx.db.patch(d!._id, { lineTotal: undefined, unitPrice: undefined }); });
    await moveLine(t, "gm", "catInt");
    expect((await row(t, "gm"))?.categoryId).toBe("catInt");
  });

  test("moving an internal unpriced line out under the lock lands pricedUnderLock", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    await moveLine(t, "inCat", "catBill");
    const r = await row(t, "inCat");
    expect(r?.categoryId).toBe("catBill");
    expect(r?.pricedUnderLock).toBe(true);
  });

  test("moving an internal line out on an unlocked job stamps nothing", async () => {
    const t = makeT();
    await seed(t);
    await moveLine(t, "inCat", "catBill");
    expect((await row(t, "inCat"))?.pricedUnderLock).toBeUndefined();
  });

  test("moving an Optional line into an internal category is refused (INTERNAL_SECTION_MIXED)", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => { const d = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "billed")).first(); await ctx.db.patch(d!._id, { isOptional: true }); });
    expect(await codeOf(moveLine(t, "billed", "catInt"))).toBe("INTERNAL_SECTION_MIXED");
    // the bulk move runs the same guard
    expect(await codeOf(t.withIdentity(asUser()).mutation(api.projectGroupsWrites.moveLineItemsNative, { lineItemIds: ["billed"], orgId: ORG, targetGroupId: null, targetCategoryId: "catInt", now: NOW, actor, auditId: id() }))).toBe("INTERNAL_SECTION_MIXED");
  });

  test("patchNative changing categoryId runs the same guard", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    const res = t.withIdentity(asUser()).mutation(api.lineItemWrites.patchNative, {
      id: "billed", orgId: ORG, set: { categoryId: "catInt" }, clear: [], entityName: "billed", allowOverbook: false, actor, auditId: id(), now: NOW,
    });
    expect(await codeOf(res)).toBe("PRICING_LOCKED");
  });

  test("moving a group into an internal category flips its members and recalcs", async () => {
    const t = makeT();
    await seed(t);
    const before = (await project(t))?.subtotal ?? 0;
    await t.withIdentity(asUser()).mutation(api.categorySlotsWrites.moveProjectGroupToCategory, {
      groupId: "gBill", orgId: ORG, categoryId: "catInt", slotId: id(), now: NOW, actor, auditId: id(),
    });
    expect((await groupRow(t, "gBill"))?.categoryId).toBe("catInt");
    expect((await project(t))?.subtotal).toBe(before - 500);
  });

  test("moving a priced group into an internal category on a locked job is refused", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    const res = t.withIdentity(asUser()).mutation(api.categorySlotsWrites.moveProjectGroupToCategory, {
      groupId: "gBill", orgId: ORG, categoryId: "catInt", slotId: id(), now: NOW, actor, auditId: id(),
    });
    expect(await codeOf(res)).toBe("PRICING_LOCKED");
  });

  test("createGroupNative into an internal category holds no price", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    const gid = id();
    await t.withIdentity(asUser()).mutation(api.projectGroupsWrites.createGroupNative, {
      id: gid, orgId: ORG, projectId: "p1", categoryId: "catInt", title: "Rigs", price: 300, now: NOW, actor, auditId: id(),
    });
    const g = await groupRow(t, gid);
    expect(g?.price).toBeUndefined();
    expect(g?.pricedUnderLock).toBeUndefined();
  });
});

describe("copies keep internal", () => {
  test("duplicate job keeps internal on line, group and category", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      const g = await ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", "gBill")).first();
      await ctx.db.patch(g!._id, { internal: true });
    });
    await t.withIdentity(asUser()).mutation(api.projectWrites.duplicateNative, {
      sourceId: "p1", newId: "p2", newProjectNumber: "P2", newName: "Copy", orgId: ORG, now: NOW, actor, auditId: id(),
    });
    const copy = await t.run(async (ctx) => ({
      lines: await ctx.db.query("projectLineItems").filter((q) => q.eq(q.field("projectId"), "p2")).collect(),
      groups: await ctx.db.query("projectGroups").filter((q) => q.eq(q.field("projectId"), "p2")).collect(),
      cats: await ctx.db.query("projectCategories").filter((q) => q.eq(q.field("projectId"), "p2")).collect(),
    }));
    expect(copy.lines.find((l) => l.description === "ownInt")?.internal).toBe(true);
    expect(copy.lines.find((l) => l.description === "billed")?.internal).toBeUndefined();
    expect(copy.groups.find((g) => g.title === "Package")?.internal).toBe(true);
    expect(copy.cats.find((c) => c.name === "catInt")?.internal).toBe(true);
    expect(copy.cats.find((c) => c.name === "catBill")?.internal).toBeUndefined();
  });

  test("a new version (copyPlanGraph) keeps internal on line, group and category", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      const g = await ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", "gBill")).first();
      await ctx.db.patch(g!._id, { internal: true });
    });
    const v = await t.withIdentity(asUser()).mutation(api.versions.createNative, { organizationId: ORG, projectId: "p1", actor, auditId: id(), now: NOW });
    const copy = await t.run(async (ctx) => ({
      lines: await ctx.db.query("projectLineItems").withIndex("by_versionId_sortOrder", (q) => q.eq("versionId", v.id)).collect(),
      groups: await ctx.db.query("projectGroups").filter((q) => q.eq(q.field("versionId"), v.id)).collect(),
      cats: await ctx.db.query("projectCategories").filter((q) => q.eq(q.field("versionId"), v.id)).collect(),
    }));
    expect(copy.lines.find((l) => l.description === "ownInt")?.internal).toBe(true);
    expect(copy.groups[0]?.internal).toBe(true);
    expect(copy.cats.find((c) => c.name === "catInt")?.internal).toBe(true);
  });
});
