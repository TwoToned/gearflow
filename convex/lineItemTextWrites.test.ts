// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { buildFinanceLines } from "./lib/financeSnapshot";
import { recalcProjectTotals } from "./lib/recalc";
import { TEXT_LINE_MAX, CATEGORY_SUBTITLE_MAX } from "./lib/textLine";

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
 * A job with a category ("Audio"), a priced group ($1,000 bundle, one rated member) and an unpriced group (one
 * custom item, $80), a loose $50 line. Another org's category and another version's category exist too.
 */
async function seed(t: T) {
  await t.run(async (ctx) => {
    for (const [id, userId] of [["m", USER], ["m2", "user_2"]]) {
      await ctx.db.insert("members", { id, organizationId: ORG, userId, role: "manager" });
    }
    await ctx.db.insert("members", { id: "m3", organizationId: OTHER, userId: "user_3", role: "manager" });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, liveVersionId: "v1", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u" });
    await ctx.db.insert("projectVersions", { id: "v2", organizationId: ORG, projectId: "p1", number: 2, contentState: "ready", createdAt: NOW, createdById: "u" });
    await ctx.db.insert("projectCategories", { id: "cat", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "cat", name: "Audio", sortOrder: 0 });
    await ctx.db.insert("projectCategories", { id: "cat-v2", organizationId: ORG, projectId: "p1", versionId: "v2", lineageId: "cat", name: "Audio", sortOrder: 0 });
    await ctx.db.insert("projectCategories", { id: "cat-other", organizationId: OTHER, projectId: "p9", versionId: "v9", lineageId: "cat-other", name: "Theirs", sortOrder: 0 });
    await ctx.db.insert("projectGroups", { id: "gPriced", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "gPriced", categoryId: "cat", title: "Package", price: 1000, quantity: 1, sortOrder: 0 });
    await ctx.db.insert("projectGroups", { id: "gFree", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "gFree", categoryId: "cat", title: "Extras", quantity: 1, sortOrder: 1 });
    const line = (id: string, extra: Record<string, unknown>) => ({
      id, organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: id, description: id, status: "CONFIRMED", type: "EQUIPMENT",
      isKitChild: false, isOptional: false, quantity: 1, sortOrder: 0, ...extra,
    });
    await ctx.db.insert("projectLineItems", line("par", { groupId: "gPriced", categoryId: "cat", modelId: "mod1", unitPrice: 300, lineTotal: 300 }) as never);
    await ctx.db.insert("projectLineItems", line("hazer", { groupId: "gFree", categoryId: "cat", isCustomItem: true, unitPrice: 80, lineTotal: 80 }) as never);
    await ctx.db.insert("projectLineItems", line("loose", { categoryId: "cat", modelId: "mod1", unitPrice: 50, lineTotal: 50, sortOrder: 1 }) as never);
  });
}

const row = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const project = (t: T) => t.run(async (ctx) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first());
const recalc = (t: T) => t.run(async (ctx) => { await recalcProjectTotals(ctx, "p1", ORG, null, NOW); });

const add = (t: T, id: string, text: string, place: { categoryId?: string; groupId?: string; versionId?: string } = {}, sub = USER, orgId = ORG) =>
  t.withIdentity(asUser(orgId, sub)).mutation(api.lineItemTextWrites.addTextLineNative, {
    id, orgId, projectId: "p1", text, ...place, now: NOW, actor: actor(sub), auditId: `au-add-${id}`,
  });
const edit = (t: T, id: string, text: string, auditId: string, sub = USER) =>
  t.withIdentity(asUser(ORG, sub)).mutation(api.lineItemTextWrites.editTextLineNative, { orgId: ORG, id, text, now: NOW, actor: actor(sub), auditId });
const remove = (t: T, id: string, sub = USER) =>
  t.withIdentity(asUser(ORG, sub)).mutation(api.lineItemTextWrites.removeTextLineNative, { orgId: ORG, id, now: NOW, actor: actor(sub), auditId: `au-rm-${id}` });

describe("addTextLineNative", () => {
  test("stores words and a place only: no model, quantity, price, status or child flag", async () => {
    const t = makeT();
    await seed(t);
    const res = await add(t, "t1", "  — Stage left —  ", { categoryId: "cat" });
    expect(res).toEqual({ id: "t1", auditId: "au-add-t1" });
    const r = await row(t, "t1");
    expect(r).toMatchObject({ type: "TEXT", description: "— Stage left —", categoryId: "cat", versionId: "v1", lineageId: "t1" });
    for (const f of ["modelId", "assetId", "bulkAssetId", "kitId", "quantity", "unitPrice", "lineTotal", "status", "isKitChild", "pricingType"]) {
      expect(r?.[f as keyof typeof r]).toBeUndefined();
    }
    expect(r?.sortOrder).toBe(2); // the end of the version's order
  });

  test("lands in a group, uncategorised, or on a non-live version", async () => {
    const t = makeT();
    await seed(t);
    await add(t, "inGroup", "Includes stands", { categoryId: "cat", groupId: "gPriced" });
    await add(t, "loose", "Note", {}).catch(() => undefined); // id taken by a gear line → refused
    await add(t, "uncat", "Note");
    await add(t, "onV2", "Draft note", { categoryId: "cat-v2", versionId: "v2" });
    expect(await row(t, "inGroup")).toMatchObject({ groupId: "gPriced", categoryId: "cat" });
    expect((await row(t, "uncat"))?.categoryId).toBeUndefined();
    expect(await row(t, "onV2")).toMatchObject({ versionId: "v2", categoryId: "cat-v2" });
  });

  test("refuses blank or too-long words, a reused id, and a place that is not this job's version", async () => {
    const t = makeT();
    await seed(t);
    await expect(add(t, "a", "   ")).rejects.toThrow(/Write something/);
    await expect(add(t, "b", "x".repeat(TEXT_LINE_MAX + 1))).rejects.toThrow(/at most/);
    await expect(add(t, "par", "dup")).rejects.toThrow(/already exists/);
    await expect(add(t, "c", "x", { categoryId: "cat-other" })).rejects.toThrow(/no longer on this version/);
    await expect(add(t, "d", "x", { categoryId: "cat-v2" })).rejects.toThrow(/no longer on this version/); // v2's category, live version
    await expect(add(t, "e", "x", { groupId: "nope" })).rejects.toThrow(/no longer on this version/);
    await expect(add(t, "f", "x", {}, "user_3", OTHER)).rejects.toThrow();
    for (const id of ["a", "b", "c", "d", "e", "f"]) expect(await row(t, id)).toBeNull();
  });

  test("Undo deletes the line while untouched, once, by its author; refuses once it was edited", async () => {
    const t = makeT();
    await seed(t);
    await add(t, "t1", "Hello", { categoryId: "cat" });
    const undoAdd = (sub = USER) =>
      t.withIdentity(asUser(ORG, sub)).mutation(api.lineItemTextWrites.undoAddTextLineNative, { orgId: ORG, id: "t1", auditId: "au-add-t1", now: NOW, actor: actor(sub) });
    await expect(undoAdd("user_2")).rejects.toThrow(/Only the person/);
    await undoAdd();
    expect(await row(t, "t1")).toBeNull();

    await add(t, "t2", "Hello", { categoryId: "cat" });
    await edit(t, "t2", "Changed", "au-ed-t2");
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemTextWrites.undoAddTextLineNative, { orgId: ORG, id: "t2", auditId: "au-add-t2", now: NOW, actor: actor() }),
    ).rejects.toThrow(/edited or moved since/);
    expect((await row(t, "t2"))?.description).toBe("Changed");
  });
});

describe("editTextLineNative", () => {
  test("edits the words with an exact Undo; nothing-changed writes nothing", async () => {
    const t = makeT();
    await seed(t);
    await add(t, "t1", "Before", { categoryId: "cat" });
    expect(await edit(t, "t1", "Before", "au-noop")).toEqual({ changed: false, auditId: null });
    expect(await edit(t, "t1", "After", "au-ed")).toEqual({ changed: true, auditId: "au-ed" });
    expect((await row(t, "t1"))?.description).toBe("After");
    const undo = () =>
      t.withIdentity(asUser(ORG)).mutation(api.lineItemTextWrites.undoEditTextLineNative, { orgId: ORG, id: "t1", auditId: "au-ed", now: NOW, actor: actor() });
    await undo();
    expect((await row(t, "t1"))?.description).toBe("Before");
    await expect(undo()).rejects.toThrow(/already undone/);
  });

  test("refuses a gear line and blank words", async () => {
    const t = makeT();
    await seed(t);
    await expect(edit(t, "par", "Rename", "au-x")).rejects.toThrow(/not a text line/);
    await add(t, "t1", "Hi");
    await expect(edit(t, "t1", " ", "au-y")).rejects.toThrow(/Write something/);
  });
});

describe("removeTextLineNative", () => {
  test("removes it and the Undo puts the same row back in the same place", async () => {
    const t = makeT();
    await seed(t);
    await add(t, "t1", "Stage left", { categoryId: "cat", groupId: "gPriced" });
    const before = await row(t, "t1");
    await remove(t, "t1");
    expect(await row(t, "t1")).toBeNull();
    const undo = () =>
      t.withIdentity(asUser(ORG)).mutation(api.lineItemTextWrites.undoRemoveTextLineNative, { orgId: ORG, id: "t1", auditId: "au-rm-t1", now: NOW, actor: actor() });
    await undo();
    expect(await row(t, "t1")).toMatchObject({
      type: "TEXT", description: "Stage left", categoryId: "cat", groupId: "gPriced", versionId: "v1", lineageId: "t1", sortOrder: before?.sortOrder,
    });
    await expect(undo()).rejects.toThrow(/already undone/);
  });

  test("the Undo refuses when the group it sat in is gone, and a gear line can't be removed here", async () => {
    const t = makeT();
    await seed(t);
    await add(t, "t1", "Stage left", { categoryId: "cat", groupId: "gFree" });
    await remove(t, "t1");
    await t.run(async (ctx) => {
      const g = await ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", "gFree")).first();
      await ctx.db.delete(g!._id);
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemTextWrites.undoRemoveTextLineNative, { orgId: ORG, id: "t1", auditId: "au-rm-t1", now: NOW, actor: actor() }),
    ).rejects.toThrow(/no longer on this version/);
    expect(await row(t, "t1")).toBeNull();
    await expect(remove(t, "par")).rejects.toThrow(/not a text line/);
  });
});

describe("a text line is never money, stock or a billed row", () => {
  test("recalc, allocation and the finance snapshot are identical with and without text lines", async () => {
    const t = makeT();
    await seed(t);
    await recalc(t);
    const without = await project(t);
    const linesWithout = await t.run(async (ctx) => buildFinanceLines(ctx, "p1", ORG));

    await add(t, "tLoose", "All mics supplied with clips", { categoryId: "cat" });
    await add(t, "tPriced", "Includes stands", { categoryId: "cat", groupId: "gPriced" });
    await add(t, "tFree", "Extras note", { categoryId: "cat", groupId: "gFree" });
    await add(t, "tUncat", "Uncategorised note");
    await recalc(t);
    const withText = await project(t);
    for (const k of ["subtotal", "equipmentRevenue", "total", "taxAmount"] as const) expect(withText?.[k]).toBe(without?.[k]);
    const linesWith = await t.run(async (ctx) => buildFinanceLines(ctx, "p1", ORG));
    expect(linesWith).toEqual(linesWithout);
    for (const id of ["tLoose", "tPriced", "tFree", "tUncat"]) {
      const r = await row(t, id);
      expect(r?.allocatedRevenue).toBeUndefined();
      expect(r?.allocationBasis).toBeUndefined();
    }
    // The priced bundle still allocates to its one gear member in full.
    expect((await row(t, "par"))?.allocatedRevenue).toBe(1000);
  });

  test("the generic writes refuse it: patch, charge-as-extra, convert to a service, and add as TEXT", async () => {
    const t = makeT();
    await seed(t);
    await add(t, "t1", "Note", { categoryId: "cat", groupId: "gPriced" });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
        id: "t1", orgId: ORG, set: { quantity: 2, unitPrice: 10 }, clear: [], entityName: "x", allowOverbook: false, actor: actor(), auditId: "au-p", now: NOW,
      }),
    ).rejects.toThrow(/TEXT_LINE|text line/);
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
        id: "par", orgId: ORG, set: { type: "TEXT" }, clear: [], entityName: "x", allowOverbook: false, actor: actor(), auditId: "au-p2", now: NOW,
      }),
    ).rejects.toThrow(/TEXT_LINE|text line/);
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemGroupExtraWrites.setChargeAsExtraNative, { id: "t1", orgId: ORG, extra: true, actor: actor(), auditId: "au-x", now: NOW }),
    ).rejects.toThrow();
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.projectServicesWrites.convertLineItemToServiceNative, { serviceId: "s1", orgId: ORG, lineItemId: "t1", now: NOW, actor: actor(), auditId: "au-s" }),
    ).rejects.toThrow(/text line/);
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, {
        id: "c1", organizationId: ORG, projectId: "p1", fields: { description: "x", quantity: 1, type: "TEXT" } as never, actor: actor(), auditId: "au-c", now: NOW,
      }),
    ).rejects.toThrow();
    const r = await row(t, "t1");
    expect(r?.quantity).toBeUndefined();
    expect(r?.chargeAsExtra).toBeUndefined();
    expect((await row(t, "par"))?.type).toBe("EQUIPMENT");
  });

  test("a duplicated job carries the text line in its place, still with no status", async () => {
    const t = makeT();
    await seed(t);
    await add(t, "t1", "Stage left", { categoryId: "cat" });
    await t.withIdentity(asUser(ORG)).mutation(api.projectWrites.duplicateNative, {
      sourceId: "p1", newId: "p2", newProjectNumber: "P2", newName: "Gig copy", orgId: ORG, now: NOW, actor: actor(), auditId: "au-dup",
    });
    const copies = await t.run(async (ctx) =>
      (await ctx.db.query("projectLineItems").collect()).filter((l) => l.projectId === "p2" && l.type === "TEXT"),
    );
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ description: "Stage left" });
    expect(copies[0].categoryId).toBeTruthy();
    expect(copies[0].status).toBeUndefined();
    expect(copies[0].isKitChild).toBeUndefined();
  });
});

describe("setCategorySubtitleNative", () => {
  const cat = (t: T) => t.run(async (ctx) => ctx.db.query("projectCategories").withIndex("by_cuid", (q) => q.eq("id", "cat")).first());
  const set = (t: T, subtitle: string | null, auditId: string, sub = USER, orgId = ORG, id = "cat") =>
    t.withIdentity(asUser(orgId, sub)).mutation(api.projectCategoriesWrites.setCategorySubtitleNative, { id, orgId, subtitle, now: NOW, actor: actor(sub), auditId });
  const undo = (t: T, auditId: string, sub = USER) =>
    t.withIdentity(asUser(ORG, sub)).mutation(api.projectCategoriesWrites.undoSetCategorySubtitleNative, { id: "cat", orgId: ORG, auditId, now: NOW, actor: actor(sub) });

  test("sets (trimmed), clears on blank (absent, never \"\"), each with an exact Undo", async () => {
    const t = makeT();
    await seed(t);
    expect(await set(t, "  Front of house · arrives Friday ", "au-1")).toEqual({ changed: true, auditId: "au-1" });
    expect((await cat(t))?.subtitle).toBe("Front of house · arrives Friday");
    expect(await set(t, "Front of house · arrives Friday", "au-noop")).toEqual({ changed: false, auditId: null });
    await set(t, "  ", "au-2");
    expect((await cat(t))?.subtitle).toBeUndefined();
    await undo(t, "au-2");
    expect((await cat(t))?.subtitle).toBe("Front of house · arrives Friday");
    await undo(t, "au-1");
    expect((await cat(t))?.subtitle).toBeUndefined();
  });

  test("the Undo refuses another person and a later change; too long and cross-org are refused", async () => {
    const t = makeT();
    await seed(t);
    await set(t, "One", "au-1");
    await expect(undo(t, "au-1", "user_2")).rejects.toThrow(/Only the person/);
    await set(t, "Two", "au-2", "user_2");
    await expect(undo(t, "au-1")).rejects.toThrow(/changed since/);
    expect((await cat(t))?.subtitle).toBe("Two");
    await expect(set(t, "x".repeat(CATEGORY_SUBTITLE_MAX + 1), "au-3")).rejects.toThrow(/at most/);
    await expect(set(t, "Mine", "au-4", "user_3", OTHER)).rejects.toThrow();
    await expect(set(t, "Mine", "au-5", USER, ORG, "cat-other")).rejects.toThrow(/Category not found/);
  });
});
