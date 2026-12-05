// @vitest-environment node
//
// ONE kit-clash rule (`findKitConflict`): a kit clashes on its own booking AND on a member unit borrowed onto an
// overlapping job. Unknown (a cut borrow read) fails closed.
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { ConvexError } from "convex/values";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { findKitConflict } from "./lib/availabilityCore";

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
const DAY = 86_400_000;
const NOW = Date.now();
const asUser = { subject: USER, orgId: ORG };
const ACTOR = { userId: USER, userName: "Alice" };

/** Kit k1 holds a1. Job p1 (the one being added to) is dated [NOW, NOW+2d]. Each borrow = a PACKED unit on a loose line of its job. */
async function seed(t: T, borrows: { id: string; start: number | null; end: number | null; status?: "PREPPED" | "CHECKED_OUT" }[]) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: "member" });
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Lighting", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "A-1", status: "AVAILABLE", condition: "GOOD", isActive: true, kitId: "k1", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", addedById: "u1" });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Target", status: "QUOTED", isTemplate: false, liveVersionId: "v-p1", rentalStartDate: NOW, rentalEndDate: NOW + 2 * DAY, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    let n = 0;
    for (const b of borrows) {
      n++;
      const dates = b.start === null ? {} : { rentalStartDate: b.start, rentalEndDate: b.end ?? undefined };
      await ctx.db.insert("projects", { id: b.id, organizationId: ORG, projectNumber: `J${n}`, name: `Job ${n}`, status: "CONFIRMED", isTemplate: false, liveVersionId: `v-${b.id}`, ...dates, createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectVersions", { id: `v-${b.id}`, organizationId: ORG, projectId: b.id, number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { id: `l-${b.id}`, organizationId: ORG, projectId: b.id, versionId: `v-${b.id}`, assetId: "a1", quantity: 1, createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectLineItemUnits", { id: `u-${b.id}`, organizationId: ORG, lineItemId: `l-${b.id}`, ordinal: 1, assetId: "a1", status: b.status ?? "PREPPED", prepStatus: "PACKED" } as never);
    }
  });
}

const clash = (t: T, start = NOW, end = NOW + 2 * DAY) =>
  t.withIdentity(asUser).query(api.kitsList.kitClash, { orgId: ORG, kitId: "k1", rentalStart: start, rentalEnd: end, excludeProjectId: "p1" });

describe("kitClash: borrowed members", () => {
  test("borrow on an overlapping job clashes", async () => {
    const t = makeT();
    await seed(t, [{ id: "p2", start: NOW + DAY, end: NOW + 3 * DAY }]);
    expect(await clash(t)).toMatchObject({ via: "borrow", projectNumber: "J1", assetTag: "A-1", message: "Kit KIT-1: A-1 is on job #J1" });
  });

  test("borrow on a non-overlapping job does not clash", async () => {
    const t = makeT();
    await seed(t, [{ id: "p2", start: NOW + 10 * DAY, end: NOW + 12 * DAY }]);
    expect(await clash(t)).toBeNull();
  });

  test("overdue borrow holds through today", async () => {
    const t = makeT();
    await seed(t, [{ id: "p2", start: NOW - 5 * DAY, end: NOW - DAY, status: "CHECKED_OUT" }]);
    // The job ended yesterday; a window starting now clashes only because the hold runs to now while the unit is out.
    expect(await clash(t, NOW, NOW + DAY)).toMatchObject({ via: "borrow", projectNumber: "J1" });
  });

  test("overdue borrow does not hold a window starting tomorrow", async () => {
    const t = makeT();
    await seed(t, [{ id: "p2", start: NOW - 5 * DAY, end: NOW - DAY, status: "CHECKED_OUT" }]);
    expect(await clash(t, NOW + DAY, NOW + 2 * DAY)).toBeNull();
  });

  test("two borrows: either window clashes", async () => {
    const t = makeT();
    await seed(t, [{ id: "p2", start: NOW + 20 * DAY, end: NOW + 21 * DAY }, { id: "p3", start: NOW + DAY, end: NOW + 2 * DAY }]);
    expect(await clash(t)).toMatchObject({ via: "borrow", projectNumber: "J2" });
  });

  test("a dateless borrow clashes with any window", async () => {
    const t = makeT();
    await seed(t, [{ id: "p2", start: null, end: null }]);
    expect(await clash(t, NOW + 400 * DAY, NOW + 401 * DAY)).toMatchObject({ via: "borrow", projectNumber: "J1" });
  });

  test("a borrow by the job being edited is not a clash with itself", async () => {
    const t = makeT();
    await seed(t, [{ id: "p1b", start: NOW, end: NOW + DAY }]);
    const r = await t.withIdentity(asUser).query(api.kitsList.kitClash, { orgId: ORG, kitId: "k1", rentalStart: NOW, rentalEnd: NOW + DAY, excludeProjectId: "p1b" });
    expect(r).toBeNull();
  });

  test("an unknown borrow read fails closed", async () => {
    const t = makeT();
    await seed(t, []);
    await t.run(async (ctx) => {
      // More member rows than a read may take: the borrow answer is unknown, never "none".
      for (let i = 0; i < 510; i++) await ctx.db.insert("kitSerializedItems", { id: `ksx${i}`, organizationId: ORG, kitId: "k1", assetId: `ax${i}`, addedById: "u1" });
    });
    const c = await t.run((ctx) => findKitConflict(ctx, { kitId: "k1", orgId: ORG, excludeProjectId: "p1", rentalStart: NOW, rentalEnd: NOW + DAY, now: NOW }));
    expect(c).toEqual({ project: null, via: "unknown" });
    expect(await clash(t)).toMatchObject({ via: "unknown", message: "Kit KIT-1: could not check borrowed members, try again" });
  });
});

describe("addKitNative", () => {
  const kargs = { id: "kl1", organizationId: ORG, projectId: "p1", kitId: "k1", pricingMode: "KIT_PRICE" as const, unitPrice: 500, kitLabel: "KIT-1 - Lighting", emitActivity: true, actor: ACTOR, auditId: "log1", now: NOW };

  test("refuses a kit borrowed onto an overlapping job (existing conflict error shape)", async () => {
    const t = makeT();
    await seed(t, [{ id: "p2", start: NOW + DAY, end: NOW + 3 * DAY }]);
    const err = await t.withIdentity(asUser).mutation(api.lineItemWrites.addKitNative, kargs).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConvexError);
    expect((err as ConvexError<{ code: string; message: string }>).data).toMatchObject({
      code: "KIT_DOUBLE_BOOKED",
      message: "Kit KIT-1: A-1 is on job #J1",
    });
  });
});
