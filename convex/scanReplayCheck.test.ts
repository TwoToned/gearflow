// @vitest-environment node
//
// FEATUREDOCS/87 "When offline and online clash": `scanIntake.replayCheck` answers, before a saved scan is
// sent, whether someone already did it online (confirm, no second write) or did it differently (hold it).
import { convexTest } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const VERSION = "v-p1";

function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
type T = ReturnType<typeof makeT>;

async function seed(t: T, unit: Record<string, unknown>, role = "warehouse") {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role });
    await ctx.db.insert("users", { id: "sam", name: "Sam", email: "sam@x.com" });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P-1", name: "Gig", status: "CONFIRMED", total: 0, liveVersionId: VERSION });
    await ctx.db.insert("projectLineItems", {
      id: "li1", organizationId: ORG, projectId: "p1", versionId: VERSION, lineageId: "li1", type: "EQUIPMENT", quantity: 1, sortOrder: 0,
      status: "CONFIRMED", checkedOutQuantity: 0, prepStatus: "PENDING", isKitChild: false, createdAt: NOW, updatedAt: NOW,
    });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "MIC-1", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectLineItemUnits", { id: "u1", organizationId: ORG, lineItemId: "li1", ordinal: 0, assetId: "a1", quantity: 1, createdAt: NOW, updatedAt: NOW, ...unit });
  });
}

const check = (t: T, operation: "deploy" | "return" | "prep", condition: "GOOD" | "DAMAGED" | "MISSING" = "GOOD", raw = "MIC-1") =>
  t.withIdentity({ subject: USER, orgId: ORG }).query(api.scanIntake.replayCheck, { orgId: ORG, projectId: "p1", expectedUserId: USER, operation, raw, condition });

describe("scanIntake.replayCheck", () => {
  test("a check-out someone already did online is already done, naming them", async () => {
    const t = makeT();
    await seed(t, { status: "CHECKED_OUT", checkedOutById: "sam", checkedOutAt: NOW });
    expect(await check(t, "deploy")).toEqual({ kind: "already", words: "Already checked out by Sam", at: NOW });
  });

  test("a check-in with a different condition than the online one is a conflict with both", async () => {
    const t = makeT();
    await seed(t, { status: "RETURNED", returnCondition: "GOOD", returnedById: "sam", returnedAt: NOW });
    expect(await check(t, "return", "DAMAGED")).toEqual({ kind: "conflict", words: "Checked in online as Good by Sam. This scan says Damaged.", at: NOW });
    expect((await check(t, "return", "GOOD")).kind).toBe("already");
  });

  test("nothing clashes when the unit is still where the scan expects, or the tag isn't on the job", async () => {
    const t = makeT();
    await seed(t, { status: "CHECKED_OUT", checkedOutById: "sam", checkedOutAt: NOW });
    expect(await check(t, "return", "GOOD")).toEqual({ kind: "clear" });
    expect(await check(t, "deploy", "GOOD", "NOPE-9")).toEqual({ kind: "clear" });
  });

  test("needs the check-in permission and the capturing user, like the replay itself", async () => {
    const t = makeT();
    await seed(t, { status: "RETURNED" }, "viewer");
    await expect(check(t, "return")).rejects.toThrow();
    await expect(
      t.withIdentity({ subject: USER, orgId: ORG }).query(api.scanIntake.replayCheck, { orgId: ORG, projectId: "p1", expectedUserId: "someone-else", operation: "return", raw: "MIC-1", condition: "GOOD" }),
    ).rejects.toThrow(/identity changed/);
  });

  test("never reads another org's unit", async () => {
    const t = makeT();
    await seed(t, { status: "CHECKED_OUT", checkedOutById: "sam", checkedOutAt: NOW, organizationId: "org_other" });
    expect(await check(t, "deploy")).toEqual({ kind: "clear" });
  });
});
