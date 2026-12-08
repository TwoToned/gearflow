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
const OTHER = "org_2";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = (orgId: string, sub = USER) => ({ subject: sub, orgId });
const actor = (sub = USER) => ({ userId: sub, userName: sub });

/**
 * v1 (live): category "cat" holding a priced group (par $300 in a $1,000 bundle), an unpriced group (hazer $80),
 * a loose $50 line; category "catFree" with one unpriced line; a SALE line, an Optional line, a kit parent with a
 * member. v2: its own category + line. Another org's line.
 */
async function seed(t: T, opts: { locked?: boolean } = {}) {
  await t.run(async (ctx) => {
    for (const [id, userId] of [["m", USER], ["m2", "user_2"]]) await ctx.db.insert("members", { id, organizationId: ORG, userId, role: "manager" });
    await ctx.db.insert("members", { id: "m3", organizationId: OTHER, userId: "user_3", role: "manager" });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, liveVersionId: "v1", pricingLocked: opts.locked ? true : undefined, createdAt: NOW, updatedAt: NOW });
    for (const [id, n] of [["v1", 1], ["v2", 2]] as const) {
      await ctx.db.insert("projectVersions", { id, organizationId: ORG, projectId: "p1", number: n, contentState: "ready", createdAt: NOW, createdById: "u" });
    }
    const cat = (id: string, versionId: string, extra: Record<string, unknown> = {}) =>
      ctx.db.insert("projectCategories", { id, organizationId: ORG, projectId: "p1", versionId, lineageId: id, name: id, sortOrder: 0, ...extra } as never);
    await cat("cat", "v1");
    await cat("catFree", "v1");
    await cat("catMixed", "v1");
    await cat("cat-v2", "v2");
    await ctx.db.insert("projectGroups", { id: "gPriced", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "gPriced", categoryId: "cat", title: "Package", price: 1000, quantity: 1, sortOrder: 0 });
    await ctx.db.insert("projectGroups", { id: "gFree", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "gFree", categoryId: "cat", title: "Extras", quantity: 1, sortOrder: 1 });
    const line = (id: string, extra: Record<string, unknown>) =>
      ctx.db.insert("projectLineItems", {
        id, organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: id, description: id, status: "CONFIRMED", type: "EQUIPMENT",
        isKitChild: false, isOptional: false, quantity: 1, sortOrder: 0, ...extra,
      } as never);
    await line("par", { groupId: "gPriced", categoryId: "cat", modelId: "mod1", unitPrice: 300, lineTotal: 300 });
    await line("hazer", { groupId: "gFree", categoryId: "cat", isCustomItem: true, unitPrice: 80, lineTotal: 80 });
    await line("loose", { categoryId: "cat", modelId: "mod1", unitPrice: 50, lineTotal: 50 });
    await line("free1", { categoryId: "catFree", isCustomItem: true });
    await line("free2", { categoryId: "catFree", isCustomItem: true, lineTotal: 0 });
    await line("sale", { categoryId: "catMixed", type: "SALE", unitPrice: 20, lineTotal: 20 });
    await line("opt", { isOptional: true, unitPrice: 10, lineTotal: 10, isCustomItem: true });
    await line("kit", { kitId: "k1", pricingMode: "KIT_PRICE", unitPrice: 100, lineTotal: 100 });
    await line("member", { isKitChild: true, parentLineItemId: "kit", childKind: "KIT" });
    await line("v2line", { versionId: "v2", categoryId: "cat-v2", unitPrice: 5, lineTotal: 5, isCustomItem: true });
    await ctx.db.insert("projectLineItems", { id: "theirs", organizationId: OTHER, projectId: "p9", versionId: "v9", lineageId: "theirs", description: "theirs", type: "EQUIPMENT", isKitChild: false, isOptional: false, quantity: 1, sortOrder: 0, isCustomItem: true } as never);
    await ctx.db.insert("projectCategories", { id: "cat-other", organizationId: OTHER, projectId: "p9", versionId: "v9", lineageId: "cat-other", name: "Theirs", sortOrder: 0 });
  });
  await recalc(t);
}

const row = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const cat = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectCategories").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const project = (t: T) => t.run(async (ctx) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first());
const recalc = (t: T) => t.run(async (ctx) => { await recalcProjectTotals(ctx, "p1", ORG, null, NOW); });

let n = 0;
const setInternal = (t: T, target: "lines" | "group" | "category", ids: string[], internal: boolean, sub = USER, orgId = ORG) =>
  t.withIdentity(asUser(orgId, sub)).mutation(api.lineItemInternalWrites.setInternalNative, {
    orgId, projectId: "p1", target, ids, internal, now: NOW, actor: actor(sub), auditId: `au-${++n}`,
  });
const undo = (t: T, auditId: string, sub = USER) =>
  t.withIdentity(asUser(ORG, sub)).mutation(api.lineItemInternalWrites.undoInternalNative, { orgId: ORG, auditId, now: NOW, actor: actor(sub) });
const codeOf = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return (e as { data?: { code?: string; message?: string } }).data; }
  return undefined;
};

describe("setInternalNative: lines", () => {
  test("marks lines internal and recalcs", async () => {
    const t = makeT();
    await seed(t);
    const before = (await project(t))?.subtotal ?? 0;
    const res = await setInternal(t, "lines", ["loose"], true);
    expect(res.changed).toBe(1);
    expect((await row(t, "loose"))?.internal).toBe(true);
    expect((await project(t))?.subtotal).toBe(before - 50);
  });

  test("un-marking stores an absent field, not false", async () => {
    const t = makeT();
    await seed(t);
    await setInternal(t, "lines", ["loose"], true);
    const res = await setInternal(t, "lines", ["loose"], false);
    expect(res.changed).toBe(1);
    const r = await row(t, "loose");
    expect("internal" in (r ?? {})).toBe(false);
  });

  test("refuses a kit child with INTERNAL_INHERITED", async () => {
    const t = makeT();
    await seed(t);
    expect((await codeOf(setInternal(t, "lines", ["member"], true)))?.code).toBe("INTERNAL_INHERITED");
  });

  test("refuses SALE with INTERNAL_TYPE_NOT_ALLOWED", async () => {
    const t = makeT();
    await seed(t);
    expect((await codeOf(setInternal(t, "lines", ["sale"], true)))?.code).toBe("INTERNAL_TYPE_NOT_ALLOWED");
  });

  test("refuses an Optional line with INTERNAL_OPTIONAL_CONFLICT", async () => {
    const t = makeT();
    await seed(t);
    expect((await codeOf(setInternal(t, "lines", ["opt"], true)))?.code).toBe("INTERNAL_OPTIONAL_CONFLICT");
  });

  test("turning off a line that is internal through its category refuses INTERNAL_INHERITED", async () => {
    const t = makeT();
    await seed(t);
    await setInternal(t, "category", ["catFree"], true);
    expect((await codeOf(setInternal(t, "lines", ["free1"], false)))?.code).toBe("INTERNAL_INHERITED");
  });

  test("cross-org ids are refused, and so is a mix of versions", async () => {
    const t = makeT();
    await seed(t);
    expect((await codeOf(setInternal(t, "lines", ["theirs"], true)))?.code).toBe("NOT_FOUND");
    expect((await codeOf(setInternal(t, "category", ["cat-other"], true)))?.code).toBe("NOT_FOUND");
    expect((await codeOf(setInternal(t, "lines", ["loose", "v2line"], true)))?.code).toBe("MIXED_VERSIONS");
    expect((await row(t, "loose"))?.internal).toBeUndefined();
    await expect(setInternal(t, "lines", ["loose"], true, "user_3", OTHER)).rejects.toBeDefined();
  });
});

describe("setInternalNative: groups and categories", () => {
  test("category flip refused while it holds a SALE line (INTERNAL_SECTION_MIXED)", async () => {
    const t = makeT();
    await seed(t);
    const e = await codeOf(setInternal(t, "category", ["catMixed"], true));
    expect(e?.code).toBe("INTERNAL_SECTION_MIXED");
    expect(e?.message).toContain("sale");
    expect((await cat(t, "catMixed"))?.internal).toBeUndefined();
  });

  test("a category flip removes its lines from the totals", async () => {
    const t = makeT();
    await seed(t);
    const before = (await project(t))?.subtotal ?? 0;
    await setInternal(t, "category", ["catFree"], true);
    expect((await cat(t, "catFree"))?.internal).toBe(true);
    expect((await project(t))?.subtotal).toBe(before); // those lines carried no money
    await setInternal(t, "group", ["gPriced"], true);
    expect((await project(t))?.subtotal).toBe(before - 1000);
  });
});

describe("the pricing lock", () => {
  test("locked live: category with only unpriced lines may flip", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    const res = await setInternal(t, "category", ["catFree"], true);
    expect(res.changed).toBe(1);
  });

  test("locked live: one priced line refuses with PRICING_LOCKED naming it", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    const e = await codeOf(setInternal(t, "lines", ["loose"], true));
    expect(e?.code).toBe("PRICING_LOCKED");
    expect(e?.message).toContain("loose");
    expect((await row(t, "loose"))?.internal).toBeUndefined();
    const g = await codeOf(setInternal(t, "group", ["gPriced"], true));
    expect(g?.code).toBe("PRICING_LOCKED");
    expect(g?.message).toContain("Package");
  });

  test("locked non-live version is exempt", async () => {
    const t = makeT();
    await seed(t, { locked: true });
    const res = await setInternal(t, "lines", ["v2line"], true);
    expect(res.changed).toBe(1);
  });

  test("undo re-runs the guard: refuses when the project got locked meanwhile", async () => {
    const t = makeT();
    await seed(t);
    const { auditId } = await setInternal(t, "lines", ["loose"], true);
    await t.run(async (ctx) => {
      const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first();
      await ctx.db.patch(p!._id, { pricingLocked: true });
    });
    expect((await codeOf(undo(t, auditId)))?.code).toBe("PRICING_LOCKED");
    expect((await row(t, "loose"))?.internal).toBe(true);
  });
});

describe("undoInternalNative", () => {
  test("restores exactly, once", async () => {
    const t = makeT();
    await seed(t);
    const before = (await project(t))?.subtotal;
    const { auditId } = await setInternal(t, "lines", ["loose", "par"], true);
    expect(await undo(t, auditId)).toEqual({ restored: 2 });
    expect("internal" in ((await row(t, "loose")) ?? {})).toBe(false);
    expect((await project(t))?.subtotal).toBe(before);
    expect((await codeOf(undo(t, auditId)))?.code).toBe("ALREADY_UNDONE");
  });

  test("refuses for another user, and after a later change (changing nothing)", async () => {
    const t = makeT();
    await seed(t);
    const { auditId } = await setInternal(t, "lines", ["loose", "par"], true);
    expect((await codeOf(undo(t, auditId, "user_2")))?.code).toBe("NOT_AUTHOR");
    await setInternal(t, "lines", ["par"], false);
    expect((await codeOf(undo(t, auditId)))?.code).toBe("CHANGED_SINCE");
    // all-or-nothing: the first entry (loose) was NOT restored
    expect((await row(t, "loose"))?.internal).toBe(true);
  });

  test("a category flip is undone exactly", async () => {
    const t = makeT();
    await seed(t);
    const { auditId } = await setInternal(t, "category", ["cat"], true);
    await undo(t, auditId);
    expect("internal" in ((await cat(t, "cat")) ?? {})).toBe(false);
  });
});

describe("Optional / charge-as-extra on Internal lines", () => {
  test("patchNative refuses isOptional on an internal-category line", async () => {
    const t = makeT();
    await seed(t);
    await setInternal(t, "category", ["catFree"], true);
    const e = await codeOf(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
        id: "free1", orgId: ORG, set: { isOptional: true }, clear: [], entityName: "free1", allowOverbook: false, actor: actor(), auditId: "au-patch", now: NOW,
      }),
    );
    expect(e?.code).toBe("INTERNAL_OPTIONAL_CONFLICT");
  });

  test("patchNative cannot set internal directly", async () => {
    const t = makeT();
    await seed(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
      id: "loose", orgId: ORG, set: { internal: true }, clear: [], entityName: "loose", allowOverbook: false, actor: actor(), auditId: "au-patch2", now: NOW,
    }).catch(() => undefined);
    expect((await row(t, "loose"))?.internal).toBeUndefined();
  });

  test("setChargeAsExtraNative refuses an internal line", async () => {
    const t = makeT();
    await seed(t);
    await setInternal(t, "lines", ["par"], true); // inside the priced group gPriced
    const e = await codeOf(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemGroupExtraWrites.setChargeAsExtraNative, {
        id: "par", orgId: ORG, extra: true, actor: actor(), auditId: "au-extra", now: NOW,
      }),
    );
    expect(e?.code).toBe("INTERNAL_OPTIONAL_CONFLICT");
  });
});
