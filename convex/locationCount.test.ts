// @vitest-environment node
// The reads behind a location's simple count: what is expected on the shelf, and one scanned unit's recorded home.
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { expectedOnShelf, placeTrail } from "./lib/locationCountFacts";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const NOW = 1_700_000_000_000;
const asMe = (t: ReturnType<typeof convexTest>, role = "member") => t.withIdentity({ subject: "u1", orgId: ORG, role });

async function seed(t: ReturnType<typeof convexTest>, role = "member") {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "mem1", organizationId: ORG, userId: "u1", role });
    await ctx.db.insert("locations", { id: "wa", organizationId: ORG, name: "Warehouse A", type: "WAREHOUSE" } as never);
    await ctx.db.insert("locations", { id: "b2", organizationId: ORG, name: "B2", type: "VEHICLE", parentId: "wa" } as never);
    await ctx.db.insert("locations", { id: "wx", organizationId: "org_2", name: "Foreign", type: "WAREHOUSE" } as never);
    await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "MAC Aura XB", isActive: true, assetType: "SERIALIZED" } as never);
    const a = (id: string, locationId: string, status: string, over: Record<string, unknown> = {}) =>
      ctx.db.insert("assets", { id, organizationId: ORG, modelId: "m1", assetTag: id.toUpperCase(), status, condition: "GOOD", isActive: true, locationId, createdAt: NOW, updatedAt: NOW, ...over } as never);
    await a("a1", "wa", "AVAILABLE");
    await a("a2", "b2", "RESERVED");
    await a("a3", "wa", "CHECKED_OUT"); // out on a job: not expected on the shelf
    await a("a4", "wa", "IN_MAINTENANCE");
    await a("a5", "wa", "AVAILABLE", { isActive: false }); // retired
    await ctx.db.insert("assets", { id: "a6", organizationId: "org_2", modelId: "m1", assetTag: "A6", status: "AVAILABLE", locationId: "wa", isActive: true, createdAt: NOW, updatedAt: NOW } as never);
  });
}

describe("count facts", () => {
  test("only available and reserved units are expected on the shelf", () => {
    expect(["AVAILABLE", "RESERVED", undefined].map(expectedOnShelf)).toEqual([true, true, true]);
    expect(["CHECKED_OUT", "IN_MAINTENANCE", "LOST", "SOLD", "RETIRED"].map(expectedOnShelf)).toEqual([false, false, false, false, false]);
    expect(placeTrail([{ name: "B2" }, { name: "Warehouse A" }])).toBe("Warehouse A / B2");
    expect(placeTrail([])).toBeNull();
  });
});

describe("locationCount.expected", () => {
  test("lists the place's and its bins' on-shelf units only, with their bin, in tag order", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const r = await asMe(t).query(api.locationCount.expected, { orgId: ORG, id: "wa" });
    expect(r?.units.map((u) => [u.assetTag, u.binName, u.name])).toEqual([["A1", null, "MAC Aura XB"], ["A2", "B2", "MAC Aura XB"]]);
    expect(r?.truncated).toBe(false);
  });

  test("another org's place is null and another org's unit never appears", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    expect(await asMe(t).query(api.locationCount.expected, { orgId: ORG, id: "wx" })).toBeNull();
  });

  test("a caller who cannot read assets is refused", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await expect(t.withIdentity({ subject: "nobody", orgId: "org_9" }).query(api.locationCount.expected, { orgId: ORG, id: "wa" })).rejects.toThrow();
  });
});

describe("locationCount.unit", () => {
  test("names where a unit is recorded, as a path", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const u = await asMe(t).query(api.locationCount.unit, { orgId: ORG, assetId: "a2" });
    expect(u).toMatchObject({ assetTag: "A2", recordedIn: "Warehouse A / B2", status: "RESERVED" });
  });

  test("another org's unit is not found", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await expect(asMe(t).query(api.locationCount.unit, { orgId: ORG, assetId: "a6" })).rejects.toThrow(/not found/i);
  });
});
