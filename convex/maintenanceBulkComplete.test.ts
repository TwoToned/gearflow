// @vitest-environment node
//
// BK-A: bulk `Mark done n` on the asset page's Maintenance tab. The same completion as the one-record verb for each
// open job (default disposition), skipping and naming what is not open, with ONE exact whole-batch Undo.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1";
const asUser = { subject: "user_1", orgId: ORG };
const asOther = { subject: "user_2", orgId: ORG };
const ACTOR = { userId: "user_1", userName: "Alice" };
const NOW = Date.now();
const DAY = 86_400_000;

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
    await ctx.db.insert("members", { id: "mv", organizationId: ORG, userId: "user_v", role: "viewer" });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m", assetTag: "A1", status: "IN_MAINTENANCE", isActive: true, updatedAt: 100 } as never);
    await ctx.db.insert("assets", { id: "a2", organizationId: ORG, modelId: "m", assetTag: "A2", status: "IN_MAINTENANCE", isActive: true, updatedAt: 100 } as never);
    for (const [id, asset, status] of [["r1", "a1", "IN_PROGRESS"], ["r2", "a2", "SCHEDULED"], ["r3", "a2", "COMPLETED"]] as const) {
      await ctx.db.insert("maintenanceRecords", { id, organizationId: ORG, type: "REPAIR", title: `Job ${id}`, status, createdAt: 1, updatedAt: 1 } as never);
      await ctx.db.insert("maintenanceRecordAssets", { id: `l_${id}`, maintenanceRecordId: id, assetId: asset, kind: "LINK" });
    }
    await ctx.db.insert("maintenanceRecords", { id: "rx", organizationId: "org_2", type: "REPAIR", title: "Theirs", status: "IN_PROGRESS", createdAt: 1, updatedAt: 1 } as never);
  });
}
const status = (t: T, id: string) => t.run(async (ctx) => (await ctx.db.query("maintenanceRecords").withIndex("by_cuid", (q) => q.eq("id", id)).first())!.status);
const assetStatus = (t: T, id: string) => t.run(async (ctx) => (await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).first())!.status);
const done = (t: T, ids: string[], who = asUser, result: "PASS" | "FAIL" = "PASS") =>
  t.withIdentity(who).mutation(api.maintenanceLifecycleWrites.bulkCompleteNative, {
    orgId: ORG, items: ids.map((id) => ({ id, auditId: `au-${id}` })), result, completedDate: NOW - DAY, actor: ACTOR, now: NOW,
  });
const undo = (t: T, ids: string[], who = asUser) =>
  t.withIdentity(who).mutation(api.maintenanceLifecycleWrites.undoBulkCompleteNative, { orgId: ORG, items: ids.map((id) => ({ id, auditId: `au-${id}` })), actor: ACTOR, now: NOW + 1 });

describe("bulkCompleteNative", () => {
  test("completes every open job, returns assets to service, skips and names what is not open or not theirs", async () => {
    const t = makeT();
    await seed(t);
    const r = await done(t, ["r1", "r2", "r3", "rx", "nope"]);
    expect(r.done.map((d) => d.id)).toEqual(["r1", "r2"]);
    expect(r.skipped).toEqual([{ id: "r3", reason: "Already done" }, { id: "rx", reason: "Not found" }, { id: "nope", reason: "Not found" }]);
    expect(await status(t, "r1")).toBe("COMPLETED");
    expect(await status(t, "rx")).toBe("IN_PROGRESS"); // another org's job untouched
    expect(await assetStatus(t, "a1")).toBe("AVAILABLE");
  });

  test("a Fail keeps the asset out of service (the server's default, not the caller's)", async () => {
    const t = makeT();
    await seed(t);
    await done(t, ["r1"], asUser, "FAIL");
    expect(await assetStatus(t, "a1")).toBe("IN_MAINTENANCE");
  });

  test("a viewer is refused, and an empty or duplicated list", async () => {
    const t = makeT();
    await seed(t);
    await expect(done(t, ["r1"], { subject: "user_v", orgId: ORG })).rejects.toThrow(/insufficient permissions/i);
    await expect(done(t, [])).rejects.toThrow(/Choose 1 to/);
    await expect(done(t, ["r1", "r1"])).rejects.toThrow(/twice/);
    expect(await status(t, "r1")).toBe("IN_PROGRESS");
  });
});

describe("undoBulkCompleteNative", () => {
  test("puts every record and asset back exactly, once", async () => {
    const t = makeT();
    await seed(t);
    await done(t, ["r1", "r2"]);
    expect(await undo(t, ["r1", "r2"])).toEqual({ restored: 2 });
    expect(await status(t, "r1")).toBe("IN_PROGRESS");
    expect(await status(t, "r2")).toBe("SCHEDULED");
    expect(await assetStatus(t, "a1")).toBe("IN_MAINTENANCE");
    await expect(undo(t, ["r1", "r2"])).rejects.toMatchObject({ data: { code: "ALREADY_UNDONE" } });
  });

  test("author only; and if ONE job moved on, NOTHING is undone", async () => {
    const t = makeT();
    await seed(t);
    await done(t, ["r1", "r2"]);
    await expect(undo(t, ["r1", "r2"], asOther)).rejects.toMatchObject({ data: { code: "NOT_AUTHOR" } });
    await t.run(async (ctx) => {
      const a = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a2")).first();
      await ctx.db.patch(a!._id, { status: "LOST", updatedAt: NOW + 7 });
    });
    await expect(undo(t, ["r1", "r2"])).rejects.toMatchObject({ data: { code: "CHANGED_SINCE" } });
    expect(await status(t, "r1")).toBe("COMPLETED"); // the first record's undo rolled back with the whole
    expect(await status(t, "r2")).toBe("COMPLETED");
  });
});
