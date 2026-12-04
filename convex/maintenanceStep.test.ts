// @vitest-environment node
//
// `maintenanceLifecycleWrites.stepNative`: Start work / Send to QA / Cancel job (the verbs that replace a free Status
// select, FEATUREDOCS/15), each with the same exact Undo as Complete and Reopen.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
type Who = Parameters<T["withIdentity"]>[0];
const ORG = "org_1";
const USER = "user_1";
const asUser: Who = { subject: USER, orgId: ORG };
const ACTOR = { userId: USER, userName: "Alice" };
const NOW = Date.now();
const base = { orgId: ORG, actor: ACTOR, now: NOW };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
async function seed(t: T, status: string, assetStatus: string) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "owner" });
    await ctx.db.insert("maintenanceRecords", { id: "r1", organizationId: ORG, type: "REPAIR", title: "Fix the desk", status, createdAt: 1, updatedAt: 1 } as never);
    for (const id of ["a1", "a2"]) {
      await ctx.db.insert("assets", { id, organizationId: ORG, modelId: "m", assetTag: id.toUpperCase(), status: assetStatus, isActive: true, updatedAt: 100 } as never);
      await ctx.db.insert("maintenanceRecordAssets", { id: `l_${id}`, maintenanceRecordId: "r1", assetId: id, kind: "LINK" });
    }
  });
}
const rec = (t: T) => t.run(async (ctx) => (await ctx.db.query("maintenanceRecords").withIndex("by_cuid", (q) => q.eq("id", "r1")).first())!);
const asset = (t: T, id: string) => t.run(async (ctx) => (await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).first())!);
const step = (t: T, s: "START" | "QA" | "CANCEL", auditId = "s1", who: Who = asUser) =>
  t.withIdentity(who).mutation(api.maintenanceLifecycleWrites.stepNative, { ...base, id: "r1", step: s, auditId });
const undo = (t: T, auditId: string) => t.withIdentity(asUser).mutation(api.maintenanceLifecycleWrites.undoNative, { orgId: ORG, id: "r1", auditId, now: NOW + 1, actor: ACTOR });

describe("stepNative", () => {
  test("Start holds the assets and moves Scheduled to In progress; its Undo restores exactly", async () => {
    const t = makeT();
    await seed(t, "SCHEDULED", "AVAILABLE");
    await step(t, "START");
    expect(await rec(t)).toMatchObject({ status: "IN_PROGRESS" });
    expect((await asset(t, "a1")).status).toBe("IN_MAINTENANCE");
    await undo(t, "s1");
    expect(await rec(t)).toMatchObject({ status: "SCHEDULED" });
    expect(await asset(t, "a1")).toMatchObject({ status: "AVAILABLE", updatedAt: 100 });
  });

  test("Send to QA only from In progress; Cancel returns assets to service and its Undo puts them back on hold", async () => {
    const t = makeT();
    await seed(t, "SCHEDULED", "AVAILABLE");
    await expect(step(t, "QA")).rejects.toMatchObject({ data: { code: "INVALID_TRANSITION" } });
    const t2 = makeT();
    await seed(t2, "IN_PROGRESS", "IN_MAINTENANCE");
    await step(t2, "QA");
    expect(await rec(t2)).toMatchObject({ status: "QA" });
    await step(t2, "CANCEL", "s2");
    expect(await rec(t2)).toMatchObject({ status: "CANCELLED" });
    expect((await asset(t2, "a1")).status).toBe("AVAILABLE");
    await undo(t2, "s2");
    expect(await rec(t2)).toMatchObject({ status: "QA" });
    expect((await asset(t2, "a1")).status).toBe("IN_MAINTENANCE");
    await expect(step(t2, "START", "s3")).rejects.toMatchObject({ data: { code: "INVALID_TRANSITION" } });
  });

  test("a completed job cannot be cancelled; an Undo refuses after a later change; another org is refused", async () => {
    const t = makeT();
    await seed(t, "COMPLETED", "AVAILABLE");
    await expect(step(t, "CANCEL")).rejects.toMatchObject({ data: { code: "INVALID_TRANSITION" } });
    const t2 = makeT();
    await seed(t2, "IN_PROGRESS", "IN_MAINTENANCE");
    await step(t2, "QA");
    await t2.run(async (ctx) => {
      const r = (await ctx.db.query("maintenanceRecords").withIndex("by_cuid", (q) => q.eq("id", "r1")).first())!;
      await ctx.db.patch(r._id, { updatedAt: NOW + 50 });
    });
    await expect(undo(t2, "s1")).rejects.toMatchObject({ data: { code: "CHANGED_SINCE" } });
    await expect(step(t2, "CANCEL", "s5", { subject: USER, orgId: "org_2" })).rejects.toThrow();
  });
});
