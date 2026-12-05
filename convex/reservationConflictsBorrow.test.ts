// @vitest-environment node
//
// A unit borrowed from a kit onto job B holds the kit up. Moving either job's dates so the two windows overlap must
// surface as a conflict on `reservationConflicts.projectConflicts` (the one-shot double-booking read), naming the
// kit job and the asset. The kit is booked on A as a kit PARENT line only (no member rows), the realistic shape.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1";
const USER = "user_1";
const DAY = 86_400_000;
const NOW = Date.now();
const asUser = { subject: USER, orgId: ORG };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}

/** Kit k1 (member a1) is booked on job A; a1 is borrowed (PACKED unit on a loose line) onto job B. Windows start apart. */
async function seed(t: T, window: { aStart: number; bStart: number }, unit: { status?: string; prepStatus?: string } = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: "owner" });
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Lighting", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "A-1", status: "AVAILABLE", condition: "GOOD", isActive: true, kitId: "k1", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", addedById: "u1" });
    for (const [id, num, start] of [["pA", "A", window.aStart], ["pB", "B", window.bStart]] as const) {
      await ctx.db.insert("projects", { id: id, organizationId: ORG, projectNumber: num, name: `Job ${num}`, status: "CONFIRMED", isTemplate: false, liveVersionId: `v-${id}`, rentalStartDate: start, rentalEndDate: start + 2 * DAY, createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectVersions", { id: `v-${id}`, organizationId: ORG, projectId: id, number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    }
    await ctx.db.insert("projectLineItems", { id: "lA", organizationId: ORG, projectId: "pA", versionId: "v-pA", kitId: "k1", quantity: 1, status: "CONFIRMED", type: "EQUIPMENT", createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("projectLineItems", { id: "lB", organizationId: ORG, projectId: "pB", versionId: "v-pB", modelId: "m1", quantity: 1, status: "CONFIRMED", type: "EQUIPMENT", createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("projectLineItemUnits", { id: "uB", organizationId: ORG, lineItemId: "lB", ordinal: 1, assetId: "a1", status: unit.status ?? "PREPPED", prepStatus: "prepStatus" in unit ? unit.prepStatus : "PACKED" } as never);
  });
}

const conflicts = (t: T, projectId: string) => t.withIdentity(asUser).query(api.reservationConflicts.projectConflicts, { projectId });

describe("projectConflicts and a kit borrow", () => {
  test("projectConflicts flags the kit job when a borrowing job is moved into overlap", async () => {
    const t = makeT();
    await seed(t, { aStart: NOW, bStart: NOW + 20 * DAY });
    expect(await conflicts(t, "pB")).toEqual([]);
    await move(t, "pB", NOW + DAY);
    const r = await conflicts(t, "pB");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ lineItemId: "lB", assetId: "a1", assetTag: "A-1", conflictingProject: { projectNumber: "A" } });
  });

  test("moving the kit's job into the borrowing job's window flags the same way", async () => {
    const t = makeT();
    await seed(t, { aStart: NOW + 20 * DAY, bStart: NOW });
    expect(await conflicts(t, "pA")).toEqual([]);
    await move(t, "pA", NOW + DAY);
    const r = await conflicts(t, "pA");
    expect(r.length).toBeGreaterThan(0);
    expect(r[0]).toMatchObject({ assetId: "a1", assetTag: "A-1", conflictingProject: { projectNumber: "B" } });
  });
});

describe("projectConflicts and a kit borrow: edges", () => {
  test("an overdue borrow still flags when viewed from the borrowing job", async () => {
    const t = makeT();
    // B ended yesterday with the unit still out; the kit job A starts today.
    await seed(t, { aStart: NOW, bStart: NOW - 5 * DAY }, { status: "CHECKED_OUT" });
    await move(t, "pB", NOW - 5 * DAY);
    const r = await conflicts(t, "pB");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ assetId: "a1", conflictingProject: { projectNumber: "A" } });
  });

  test("a cancelled unit is no conflict", async () => {
    const t = makeT();
    await seed(t, { aStart: NOW, bStart: NOW }, { status: "CANCELLED" });
    expect(await conflicts(t, "pB")).toEqual([]);
    expect(await conflicts(t, "pA")).toEqual([]);
  });

  test("an unpacked unit is no conflict", async () => {
    const t = makeT();
    await seed(t, { aStart: NOW, bStart: NOW }, { status: "CONFIRMED", prepStatus: undefined });
    expect(await conflicts(t, "pB")).toEqual([]);
    expect(await conflicts(t, "pA")).toEqual([]);
  });

  test("two overlapping kit bookings are both named", async () => {
    const t = makeT();
    await seed(t, { aStart: NOW, bStart: NOW });
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { id: "pC", organizationId: ORG, projectNumber: "C", name: "Job C", status: "CONFIRMED", isTemplate: false, liveVersionId: "v-pC", rentalStartDate: NOW, rentalEndDate: NOW + DAY, createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectLineItems", { id: "lC", organizationId: ORG, projectId: "pC", versionId: "v-pC", kitId: "k1", quantity: 1, status: "CONFIRMED", type: "EQUIPMENT", createdAt: NOW, updatedAt: NOW } as never);
    });
    const r = await conflicts(t, "pB");
    expect(r.map((c) => c.conflictingProject.projectNumber).sort()).toEqual(["A", "C"]);
  });

  test("a kit read cut past the member cap is unknown, never a clean no-conflicts", async () => {
    const t = makeT();
    await seed(t, { aStart: NOW, bStart: NOW + 20 * DAY }, { status: "CANCELLED" });
    await t.run(async (ctx) => {
      for (let i = 0; i < 510; i++) await ctx.db.insert("kitSerializedItems", { id: `ksx${i}`, organizationId: ORG, kitId: "k1", assetId: `ax${i}`, addedById: "u1" });
    });
    await expect(conflicts(t, "pA")).rejects.toThrow(/KIT_BORROW_CHECK_INCOMPLETE/);
  });

  // The kit model has no kit-in-kit membership: a kit's members are assets, so an outer kit booked on A does not carry an
  // inner kit's member borrowed on B. Pinned as "not flagged": a limitation shared with findKitConflict / loadBorrowedMembers.
  test("an inner kit's member borrowed on B does not flag the outer kit's job", async () => {
    const t = makeT();
    await seed(t, { aStart: NOW, bStart: NOW });
    await t.run(async (ctx) => {
      await ctx.db.insert("kits", { id: "k2", organizationId: ORG, assetTag: "KIT-2", name: "Outer", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      const la = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "lA")).first();
      await ctx.db.patch(la!._id, { kitId: "k2" });
    });
    expect(await conflicts(t, "pA")).toEqual([]);
  });
});

async function move(t: T, projectId: string, start: number) {
  await t.run(async (ctx) => {
    const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
    await ctx.db.patch(p!._id, { rentalStartDate: start, rentalEndDate: start + 2 * DAY });
  });
}