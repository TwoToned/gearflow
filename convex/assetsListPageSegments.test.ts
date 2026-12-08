// @vitest-environment node
//
// The Assets list's derived segments (Due for T&T, Needs attention), the On job /
// Next due row extras and bulkAssets.listPage's multi-value filters. Derived on
// read; cross-tenant rows must never appear.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { dueAssetMap } from "./lib/assetAttention";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;

const ORG = "org_1";
const OTHER = "org_2";
const USER = "user_1";
const asUser = { subject: USER, orgId: ORG };
const DAY = 86_400_000;

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}

async function seed(t: T, now: number) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "owner" });
    await ctx.db.insert("models", { id: "mdl", organizationId: ORG, name: "Par" });
    const base = { organizationId: ORG, modelId: "mdl", isActive: true };
    await ctx.db.insert("assets", { ...base, id: "ok", assetTag: "A-OK", status: "AVAILABLE", condition: "GOOD" });
    await ctx.db.insert("assets", { ...base, id: "due", assetTag: "A-DUE", status: "AVAILABLE", condition: "GOOD" });
    await ctx.db.insert("assets", { ...base, id: "late", assetTag: "A-LATE", status: "AVAILABLE", condition: "GOOD" });
    await ctx.db.insert("assets", { ...base, id: "bad", assetTag: "A-BAD", status: "AVAILABLE", condition: "DAMAGED" });
    await ctx.db.insert("assets", { ...base, id: "out", assetTag: "A-OUT", status: "CHECKED_OUT", condition: "GOOD" });
    await ctx.db.insert("assets", { ...base, id: "gone", assetTag: "A-GONE", status: "RETIRED", isActive: false });
    const tt = { organizationId: ORG, description: "x", isActive: true };
    await ctx.db.insert("testTagAssets", { ...tt, id: "t1", testTagId: "T1", assetId: "due", nextDueDate: now + 10 * DAY });
    await ctx.db.insert("testTagAssets", { ...tt, id: "t2", testTagId: "T2", assetId: "late", nextDueDate: now - 5 * DAY });
    await ctx.db.insert("testTagAssets", { ...tt, id: "t3", testTagId: "T3", assetId: "ok", nextDueDate: now + 200 * DAY });
    // Another org's asset that is due: must never show up for ORG.
    await ctx.db.insert("assets", { organizationId: OTHER, modelId: "mdl-x", id: "foreign", assetTag: "X-1", status: "AVAILABLE", condition: "DAMAGED", isActive: true });
    await ctx.db.insert("testTagAssets", { organizationId: OTHER, description: "x", isActive: true, id: "t9", testTagId: "T9", assetId: "foreign", nextDueDate: now - DAY });
    // A job with one unit of "out" checked out.
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P-1", name: "Gig", status: "CHECKED_OUT", isTemplate: false, createdAt: now, updatedAt: now });
    await ctx.db.insert("projectLineItems", { id: "li1", organizationId: ORG, projectId: "p1", description: "Par", quantity: 1 } as never);
    await ctx.db.insert("projectLineItemUnits", { id: "u1", organizationId: ORG, lineItemId: "li1", ordinal: 1, assetId: "out", status: "CHECKED_OUT" });
  });
}

const tagsOf = (r: { assets: { assetTag: string }[] }) => r.assets.map((a) => a.assetTag).sort();

describe("assets.listPage segments", () => {
  test("Due for T&T includes overdue and soon, excludes far-off and other orgs", async () => {
    const t = makeT();
    const now = Date.now();
    await seed(t, now);
    const r = await t.withIdentity(asUser).query(api.assets.listPage, { orgId: ORG, segment: "due", now });
    expect(tagsOf(r)).toEqual(["A-DUE", "A-LATE"]);
  });

  test("Due for T&T is the Test & tag list's own rule: never tested is due (not overdue), past the 14-day window or failed is not", async () => {
    const t = makeT();
    const now = Date.now();
    await seed(t, now);
    await t.run(async (ctx) => {
      const base = { organizationId: ORG, modelId: "mdl", isActive: true, status: "AVAILABLE", condition: "GOOD" } as const;
      await ctx.db.insert("assets", { ...base, id: "new", assetTag: "A-NEW" });
      await ctx.db.insert("assets", { ...base, id: "later", assetTag: "A-LATER" });
      await ctx.db.insert("assets", { ...base, id: "failed", assetTag: "A-FAILED" });
      const tt = { organizationId: ORG, description: "x", isActive: true };
      await ctx.db.insert("testTagAssets", { ...tt, id: "t4", testTagId: "T4", assetId: "new" }); // never tested, no date
      await ctx.db.insert("testTagAssets", { ...tt, id: "t5", testTagId: "T5", assetId: "later", nextDueDate: now + 20 * DAY, lastTestDate: now - 300 * DAY });
      await ctx.db.insert("testTagAssets", { ...tt, id: "t6", testTagId: "T6", assetId: "failed", status: "FAILED", nextDueDate: now + 5 * DAY, lastTestDate: now });
    });
    const due = await t.withIdentity(asUser).query(api.assets.listPage, { orgId: ORG, segment: "due", now });
    expect(tagsOf(due)).toEqual(["A-DUE", "A-LATE", "A-NEW"]);
    const attention = await t.withIdentity(asUser).query(api.assets.listPage, { orgId: ORG, segment: "attention", now });
    expect(tagsOf(attention)).not.toContain("A-NEW"); // due, but not overdue
    expect(tagsOf(attention)).toContain("A-FAILED"); // a failed safety test always needs attention
  });

  test("a FAILED tag needs attention even with a far-future date (outside the due range read)", async () => {
    const t = makeT();
    const now = Date.now();
    await seed(t, now);
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", { organizationId: ORG, modelId: "mdl", isActive: true, status: "AVAILABLE" as const, condition: "GOOD" as const, id: "f2", assetTag: "A-F2" });
      const tt = { organizationId: ORG, description: "x", isActive: true, status: "FAILED" } as const;
      await ctx.db.insert("testTagAssets", { ...tt, id: "t7", testTagId: "T7", assetId: "f2", nextDueDate: now + 300 * DAY, lastTestDate: now });
      // Another org's failed tag on the same asset id must not count.
      await ctx.db.insert("testTagAssets", { ...tt, organizationId: OTHER, id: "t8", testTagId: "T8", assetId: "ok", nextDueDate: now + 300 * DAY });
    });
    const r = await t.withIdentity(asUser).query(api.assets.listPage, { orgId: ORG, segment: "attention", now });
    expect(tagsOf(r)).toContain("A-F2");
    expect(tagsOf(r)).not.toContain("A-OK");
    expect(r.segmentCounts.due).toBe(2);
  });

  test("Needs attention = poor/damaged, in maintenance or overdue T&T", async () => {
    const t = makeT();
    const now = Date.now();
    await seed(t, now);
    const r = await t.withIdentity(asUser).query(api.assets.listPage, { orgId: ORG, segment: "attention", now });
    expect(tagsOf(r)).toEqual(["A-BAD", "A-LATE"]);
  });

  test("on-jobs and retired segments; retired reads inactive rows", async () => {
    const t = makeT();
    const now = Date.now();
    await seed(t, now);
    const q = t.withIdentity(asUser);
    expect(tagsOf(await q.query(api.assets.listPage, { orgId: ORG, segment: "on-jobs" }))).toEqual(["A-OUT"]);
    expect(tagsOf(await q.query(api.assets.listPage, { orgId: ORG, segment: "retired" }))).toEqual(["A-GONE"]);
  });

  test("an unknown segment reads as All; modelIdIn filters", async () => {
    const t = makeT();
    await seed(t, Date.now());
    const q = t.withIdentity(asUser);
    expect((await q.query(api.assets.listPage, { orgId: ORG, segment: "bogus" })).total).toBe(5);
    expect((await q.query(api.assets.listPage, { orgId: ORG, modelIdIn: ["nope"] })).total).toBe(0);
  });

  test("a caller from another org is rejected", async () => {
    const t = makeT();
    await seed(t, Date.now());
    await expect(t.withIdentity({ subject: USER, orgId: OTHER }).query(api.assets.listPage, { orgId: ORG })).rejects.toThrow();
  });
});

describe("assets.rowExtras", () => {
  test("returns next due and the job a unit is out on; skips foreign ids", async () => {
    const t = makeT();
    const now = Date.now();
    await seed(t, now);
    const r = await t.withIdentity(asUser).query(api.assets.rowExtras, { orgId: ORG, ids: ["due", "out", "foreign", "missing"] });
    expect(r.due.nextDue).toBe(now + 10 * DAY);
    expect(r.out.job).toEqual({ id: "p1", name: "Gig", number: "P-1" });
    expect(r.out.nextDue).toBeNull();
    expect(r.foreign).toBeUndefined();
    expect(r.missing).toBeUndefined();
  });

  test("a caller from another org is rejected", async () => {
    const t = makeT();
    await seed(t, Date.now());
    await expect(t.withIdentity({ subject: USER, orgId: OTHER }).query(api.assets.rowExtras, { orgId: ORG, ids: ["due"] })).rejects.toThrow();
  });
});

describe("rowExtras per-field permissions and bounded reads", () => {
  test("a caller without project/test-tag read gets no job and no nextDue, and no error", async () => {
    const t = makeT();
    const now = Date.now();
    await seed(t, now);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "nobody", role: "nobody" });
    });
    const r = await t.withIdentity({ subject: "nobody", orgId: ORG }).query(api.assets.rowExtras, { orgId: ORG, ids: ["out", "due"] });
    expect(r.out).toEqual({});
    expect(r.due).toEqual({});
  });

  test("an agent key without project/test-tag read scope gets no job and no nextDue; with scope it does", async () => {
    const t = makeT();
    const now = Date.now();
    await seed(t, now);
    const key = (id: string, scopes: string[]) =>
      t.run(async (ctx) => {
        await ctx.db.insert("apiKeys", {
          id, organizationId: ORG, name: id, prefix: "gf_live_aaaaaa", tokenHash: id,
          scopes: JSON.stringify(scopes), isActive: true, actingUserId: USER, createdById: USER,
        });
      });
    await key("narrow", ["asset:read"]);
    await key("wide", ["asset:read", "project:read", "testTag:read"]);
    const narrow = await t.withIdentity({ ...asUser, akid: "narrow" }).query(api.assets.rowExtras, { orgId: ORG, ids: ["out", "due"] });
    expect(narrow.out).toEqual({});
    expect(narrow.due).toEqual({});
    const wide = await t.withIdentity({ ...asUser, akid: "wide" }).query(api.assets.rowExtras, { orgId: ORG, ids: ["out", "due"] });
    expect(wide.out.job?.id).toBe("p1");
    expect(wide.due.nextDue).toBe(now + 10 * DAY);
  });

  test("inactive schedules cannot use up the per-asset cap", async () => {
    const t = makeT();
    const now = Date.now();
    await seed(t, now);
    await t.run(async (ctx) => {
      for (let i = 0; i < 8; i++) {
        await ctx.db.insert("testTagAssets", { organizationId: ORG, description: "old", isActive: false, id: `old${i}`, testTagId: `O${i}`, assetId: "ok", nextDueDate: now - (i + 1) * DAY });
      }
    });
    const r = await t.withIdentity(asUser).query(api.assets.rowExtras, { orgId: ORG, ids: ["ok"] });
    expect(r.ok.nextDue).toBe(now + 200 * DAY);
  });
});

describe("dueAssetMap truncation", () => {
  test("reports truncated only when the cap is exceeded by ACTIVE rows", async () => {
    const t = makeT();
    const now = Date.now();
    await seed(t, now);
    await t.run(async (ctx) => {
      await ctx.db.insert("testTagAssets", { organizationId: ORG, description: "x", isActive: false, id: "inact", testTagId: "I", assetId: "ok", nextDueDate: now - DAY });
    });
    const read = (cap: number) =>
      t.run(async (ctx) => {
        const r = await dueAssetMap(ctx, ORG, now, cap);
        return { truncated: r.truncated, ids: [...r.due.keys()].sort() };
      });
    const capped = await read(1);
    expect(capped.truncated).toBe(true);
    expect(capped.ids).toHaveLength(1);
    const whole = await read(2);
    expect(whole.truncated).toBe(false);
    expect(whole.ids).toEqual(["due", "late"]);
  });

  test("listPage reports dueCap only when the set was cut short", async () => {
    const t = makeT();
    const now = Date.now();
    await seed(t, now);
    const r = await t.withIdentity(asUser).query(api.assets.listPage, { orgId: ORG, segment: "due", now });
    expect(r.dueCap).toBeNull();
  });
});

describe("bulkAssets.listPage multi-value filters", () => {
  test("statusIn / locationIdIn / tagsHasSome / modelIdIn narrow; foreign rows excluded", async () => {
    const t = makeT();
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "owner" });
      await ctx.db.insert("models", { id: "m-a", organizationId: ORG, name: "Cable" });
      const b = { organizationId: ORG, isActive: true, totalQuantity: 10, availableQuantity: 10 };
      await ctx.db.insert("bulkAssets", { ...b, id: "b1", modelId: "m-a", assetTag: "B1", status: "ACTIVE", locationId: "l1", tags: ["xlr"] });
      await ctx.db.insert("bulkAssets", { ...b, id: "b2", modelId: "m-a", assetTag: "B2", status: "ACTIVE", locationId: "l2", tags: ["dmx"] });
      await ctx.db.insert("bulkAssets", { ...b, id: "b3", modelId: "m-a", assetTag: "B3", status: "LOW_STOCK", locationId: "l1" });
      await ctx.db.insert("bulkAssets", { ...b, organizationId: OTHER, id: "bx", modelId: "m-a", assetTag: "BX", status: "ACTIVE", locationId: "l1", tags: ["xlr"] });
    });
    const q = t.withIdentity(asUser);
    const tagsOfBulk = async (extra: object) =>
      (await q.query(api.bulkAssets.listPage, { orgId: ORG, ...extra })).bulkAssets.map((x) => x.assetTag).sort();
    expect(await tagsOfBulk({ locationIdIn: ["l1"] })).toEqual(["B1", "B3"]);
    expect(await tagsOfBulk({ statusIn: ["LOW_STOCK", "ACTIVE"], locationIdIn: ["l1", "l2"] })).toEqual(["B1", "B2", "B3"]);
    expect(await tagsOfBulk({ tagsHasSome: ["xlr", "dmx"] })).toEqual(["B1", "B2"]);
    expect(await tagsOfBulk({ modelIdIn: ["other"] })).toEqual([]);
    expect(await tagsOfBulk({})).toEqual(["B1", "B2", "B3"]);
  });
});
