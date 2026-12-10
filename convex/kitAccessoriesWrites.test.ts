// @vitest-environment node
//
// Task 10: kitAccessories writes. Every refusal, plus add / update / remove each with its exact Undo.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1";
const OTHER = "org_2";
const asUser = { subject: "user_1", orgId: ORG };
const asOther = { subject: "user_2", orgId: ORG };
const asForeign = { subject: "user_3", orgId: OTHER };
const ACTOR = { userId: "user_1", userName: "Alice" };
const NOW = 1_800_000_000_000;

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: "user_1", role: "owner" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: "owner" });
    await ctx.db.insert("members", { id: "mf", organizationId: OTHER, userId: "user_3", role: "owner" });
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "K-1", name: "Cables", status: "AVAILABLE", isActive: true });
    await ctx.db.insert("kits", { id: "kx", organizationId: OTHER, assetTag: "K-X", name: "Foreign", status: "AVAILABLE", isActive: true });
    await ctx.db.insert("bulkAssets", { id: "b1", organizationId: ORG, modelId: "bm", assetTag: "B-1", totalQuantity: 10, availableQuantity: 10, status: "ACTIVE", isActive: true });
    await ctx.db.insert("bulkAssets", { id: "bx", organizationId: OTHER, modelId: "bm", assetTag: "B-X", totalQuantity: 10, availableQuantity: 10, status: "ACTIVE", isActive: true });
  });
}

const W = (t: T, who = asUser) => t.withIdentity(who);
let n = 0;
const aid = () => `a${++n}`;
type AddArgs = { kitId?: string; bulkAssetId?: string; name?: string; quantity?: number; inclusion?: "DEFAULT" | "OPTIONAL"; notes?: string };
const add = (t: T, a: AddArgs, who = asUser, auditId = aid()) =>
  W(t, who).mutation(api.kitAccessoriesWrites.addNative, { orgId: ORG, kitId: "k1", quantity: 2, inclusion: "DEFAULT", actor: ACTOR, auditId, now: NOW, ...a });
const update = (t: T, id: string, set: { quantity?: number; inclusion?: "DEFAULT" | "OPTIONAL"; notes?: string }, who = asUser, auditId = aid()) =>
  W(t, who).mutation(api.kitAccessoriesWrites.updateNative, { orgId: ORG, id, set, actor: ACTOR, auditId, now: NOW });
const remove = (t: T, id: string, auditId = aid()) =>
  W(t).mutation(api.kitAccessoriesWrites.removeNative, { orgId: ORG, id, actor: ACTOR, auditId, now: NOW });
const undo = (t: T, auditId: string, who = asUser) =>
  W(t, who).mutation(api.kitAccessoriesWrites.undoNative, { orgId: ORG, auditId, actor: ACTOR, now: NOW + 1 });
const rows = (t: T) => t.run(async (ctx) => await ctx.db.query("kitAccessories").collect());
const code = (e: unknown) => (e as { data?: { code?: string } }).data?.code;
const refusal = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return code(e); }
  return "NO_ERROR";
};

describe("kitAccessories add", () => {
  test("adds a stock accessory and a free-text one, listed in order", async () => {
    const t = makeT(); await seed(t);
    await add(t, { bulkAssetId: "b1", quantity: 3, inclusion: "OPTIONAL" });
    await add(t, { name: "  Gaffer tape ", notes: "black" });
    const list = await W(t).query(api.kitAccessories.listByKit, { orgId: ORG, kitId: "k1" });
    expect(list.map((r) => [r.bulkAssetId, r.name, r.quantity, r.inclusion, r.sortOrder])).toEqual([
      ["b1", undefined, 3, "OPTIONAL", 0],
      [undefined, "Gaffer tape", 2, "DEFAULT", 1],
    ]);
  });

  test("the activity line names a stock accessory by its model, never by its raw id", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => { await ctx.db.insert("models", { id: "bm", organizationId: ORG, name: "XLR 5m", assetType: "BULK", isActive: true } as never); });
    await add(t, { bulkAssetId: "b1", quantity: 3, inclusion: "OPTIONAL" });
    const logs = await t.run(async (ctx) => await ctx.db.query("activityLogs").collect());
    const line = logs.map((l) => l.summary ?? "").find((s) => s.startsWith("Added"));
    expect(line).toBe("Added optional accessory 3x XLR 5m to kit K-1");
  });

  test("with no readable model the line falls back to the stock item's tag", async () => {
    const t = makeT(); await seed(t);
    await add(t, { bulkAssetId: "b1" });
    const logs = await t.run(async (ctx) => await ctx.db.query("activityLogs").collect());
    expect(logs.map((l) => l.summary ?? "").find((s) => s.startsWith("Added"))).toBe("Added default accessory 2x B-1 to kit K-1");
  });

  test.each([
    ["neither bulkAssetId nor name", { }],
    ["both bulkAssetId and name", { bulkAssetId: "b1", name: "x" }],
    ["an empty (whitespace) name", { name: "   " }],
    ["a stock item with a blank name", { bulkAssetId: "b1", name: "   " }],
    ["quantity 0", { name: "x", quantity: 0 }],
    ["quantity 1000", { name: "x", quantity: 1000 }],
    ["a fractional quantity", { name: "x", quantity: 1.5 }],
    ["a name over 120 chars", { name: "x".repeat(121) }],
  ] as [string, AddArgs][])("refuses %s", async (_label, args) => {
    const t = makeT(); await seed(t);
    const c = await refusal(add(t, args));
    expect(["KIT_ACCESSORY_INVALID", "INVALID_FIELD"]).toContain(c);
    expect(await rows(t)).toHaveLength(0);
  });

  test("refuses a duplicate stock item and a duplicate typed name (case-insensitive)", async () => {
    const t = makeT(); await seed(t);
    await add(t, { bulkAssetId: "b1" });
    await add(t, { name: "Tape" });
    expect(await refusal(add(t, { bulkAssetId: "b1" }))).toBe("KIT_ACCESSORY_DUPLICATE");
    expect(await refusal(add(t, { name: "tape" }))).toBe("KIT_ACCESSORY_DUPLICATE");
    expect(await rows(t)).toHaveLength(2);
  });

  test("refuses a bulk asset or kit from another org", async () => {
    const t = makeT(); await seed(t);
    expect(await refusal(add(t, { bulkAssetId: "bx" }))).toBe("FORBIDDEN");
    expect(await refusal(add(t, { name: "x", kitId: "kx" }))).toBe("NOT_FOUND");
    expect(await rows(t)).toHaveLength(0);
  });

  test("a caller from another org is refused outright", async () => {
    const t = makeT(); await seed(t);
    await expect(add(t, { name: "x" }, asForeign)).rejects.toThrow();
    await expect(W(t, asForeign).query(api.kitAccessories.listByKit, { orgId: ORG, kitId: "k1" })).rejects.toThrow();
    expect(await rows(t)).toHaveLength(0);
  });

  test("listByKit refuses a foreign kit id for the caller's own org", async () => {
    const t = makeT(); await seed(t);
    expect(await refusal(W(t).query(api.kitAccessories.listByKit, { orgId: ORG, kitId: "kx" }))).toBe("NOT_FOUND");
  });
});

describe("add Undo", () => {
  test("removes the row, once", async () => {
    const t = makeT(); await seed(t);
    const { auditId } = await add(t, { name: "Tape" });
    await undo(t, auditId);
    expect(await rows(t)).toHaveLength(0);
    expect(await refusal(undo(t, auditId))).toBe("ALREADY_UNDONE");
  });

  test("refuses after a later edit, keeping the row", async () => {
    const t = makeT(); await seed(t);
    const { id, auditId } = await add(t, { name: "Tape" });
    await update(t, id, { quantity: 5 });
    expect(await refusal(undo(t, auditId))).toBe("KIT_ACCESSORY_CHANGED");
    expect(await rows(t)).toHaveLength(1);
  });

  test("refuses another person's Undo", async () => {
    const t = makeT(); await seed(t);
    const { auditId } = await add(t, { name: "Tape" });
    const c = await refusal(W(t, asOther).mutation(api.kitAccessoriesWrites.undoNative, { orgId: ORG, auditId, actor: { userId: "user_2", userName: "Bob" }, now: NOW }));
    expect(c).toBe("NOT_AUTHOR");
    expect(await rows(t)).toHaveLength(1);
  });

  test("refuses after the server window", async () => {
    const t = makeT(); await seed(t);
    const { auditId } = await add(t, { name: "Tape" });
    const realNow = Date.now;
    Date.now = () => realNow() + 11 * 60 * 1000;
    try {
      await expect(undo(t, auditId)).rejects.toThrow(/10 minutes/);
    } finally { Date.now = realNow; }
    expect(await rows(t)).toHaveLength(1);
  });
});

describe("update and its Undo", () => {
  test("changes only the named fields and undoes exactly", async () => {
    const t = makeT(); await seed(t);
    const { id } = await add(t, { name: "Tape", quantity: 2, notes: "black" });
    const r = await update(t, id, { quantity: 4, inclusion: "OPTIONAL", notes: "" });
    expect(r.changed).toBe(true);
    let [row] = await rows(t);
    expect([row.quantity, row.inclusion, row.notes, row.name]).toEqual([4, "OPTIONAL", undefined, "Tape"]);
    await undo(t, r.auditId!);
    [row] = await rows(t);
    expect([row.quantity, row.inclusion, row.notes]).toEqual([2, "DEFAULT", "black"]);
  });

  test("a no-op edit reports nothing changed and offers no Undo", async () => {
    const t = makeT(); await seed(t);
    const { id } = await add(t, { name: "Tape", quantity: 2 });
    expect(await update(t, id, { quantity: 2 })).toMatchObject({ changed: false, auditId: null });
  });

  test("refuses out-of-range edits and a foreign-org accessory", async () => {
    const t = makeT(); await seed(t);
    const { id } = await add(t, { name: "Tape" });
    expect(await refusal(update(t, id, { quantity: 1000 }))).toBe("INVALID_FIELD");
    expect(await refusal(W(t, asForeign).mutation(api.kitAccessoriesWrites.updateNative, { orgId: OTHER, id, set: { quantity: 3 }, actor: ACTOR, auditId: aid(), now: NOW }))).toBe("NOT_FOUND");
  });

  test("Undo refuses when a later edit moved the field", async () => {
    const t = makeT(); await seed(t);
    const { id } = await add(t, { name: "Tape", quantity: 2 });
    const r = await update(t, id, { quantity: 4 });
    await update(t, id, { quantity: 9 });
    expect(await refusal(undo(t, r.auditId!))).toBe("CHANGED_SINCE");
    expect((await rows(t))[0].quantity).toBe(9);
  });
});

describe("remove and its Undo", () => {
  test("re-creates the same row from its audit snapshot, once", async () => {
    const t = makeT(); await seed(t);
    const { id } = await add(t, { bulkAssetId: "b1", quantity: 3, inclusion: "OPTIONAL", notes: "spare" });
    const before = (await rows(t))[0];
    const { auditId } = await remove(t, id);
    expect(await rows(t)).toHaveLength(0);
    await undo(t, auditId);
    const [back] = await rows(t);
    expect(back).toMatchObject({ id, bulkAssetId: "b1", quantity: 3, inclusion: "OPTIONAL", notes: "spare", sortOrder: before.sortOrder, addedById: "user_1" });
    expect(await refusal(undo(t, auditId))).toBe("ALREADY_UNDONE");
  });

  test("refuses when the kit gained the same stock item meanwhile", async () => {
    const t = makeT(); await seed(t);
    const { id } = await add(t, { bulkAssetId: "b1" });
    const { auditId } = await remove(t, id);
    await add(t, { bulkAssetId: "b1" });
    expect(await refusal(undo(t, auditId))).toBe("KIT_ACCESSORY_CHANGED");
    expect(await rows(t)).toHaveLength(1);
  });

  test("an Undo of an Undo's own marker row is not undoable", async () => {
    const t = makeT(); await seed(t);
    const { auditId } = await add(t, { name: "Tape" });
    await undo(t, auditId);
    expect(await refusal(undo(t, `undo:${auditId}`))).toBe("NOT_UNDOABLE");
  });
});

describe("kit delete with accessories", () => {
  test("deleteNative removes the kit's accessories with it (no orphans)", async () => {
    const t = makeT(); await seed(t);
    await add(t, { name: "Tape" });
    await W(t).mutation(api.kitWrites.deleteNative, { id: "k1", orgId: ORG, actor: ACTOR, auditId: aid(), now: NOW });
    expect(await rows(t)).toHaveLength(0);
  });
});
