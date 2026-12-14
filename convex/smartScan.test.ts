// @vitest-environment node
//
// smartScan.lookup — the smart scanner's ONE scan lookup (FEATUREDOCS/12 "Smart scanner"): verdict, pick
// progress, next up nearest first, same-model swaps for a blocked unit, a case's contents and short.
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const OTHER = "org_other";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const DAY = 86_400_000;
const V1 = "v1";
const asUser = (orgId: string) => ({ subject: USER, orgId });

function makeT() {
  return convexTest(schema, modules);
}
type T = ReturnType<typeof makeT>;

const line = (id: string, extra: Record<string, unknown> = {}) => ({
  id, organizationId: ORG, projectId: "p1", versionId: V1, lineageId: id, type: "EQUIPMENT" as const, quantity: 1,
  sortOrder: 0, status: "CONFIRMED" as const, isKitChild: false, createdAt: NOW, updatedAt: NOW, ...extra,
});
const asset = (id: string, tag: string, extra: Record<string, unknown> = {}) => ({
  id, organizationId: ORG, modelId: "xb", assetTag: tag, status: "AVAILABLE" as const, condition: "GOOD" as const,
  isActive: true, createdAt: NOW, updatedAt: NOW, ...extra,
});

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m-1", organizationId: ORG, userId: USER, role: "member" });
    await ctx.db.insert("projects", {
      id: "p1", organizationId: ORG, projectNumber: "2341", name: "Hilton gala", status: "PREPPING", total: 0,
      liveVersionId: V1, rentalStartDate: NOW + 2 * DAY, rentalEndDate: NOW + 4 * DAY, createdAt: NOW, updatedAt: NOW,
    });
    await ctx.db.insert("projectVersions", { id: V1, organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: USER });
    await ctx.db.insert("locations", { id: "wa", organizationId: ORG, name: "Warehouse A", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("locations", { id: "b2", organizationId: ORG, name: "B2", parentId: "wa", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("locations", { id: "b3", organizationId: ORG, name: "B3", parentId: "wa", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("locations", { id: "c9", organizationId: ORG, name: "Cage", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("models", { id: "xb", organizationId: ORG, name: "MAC Aura XB", categoryId: "wash", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("models", { id: "pxl", organizationId: ORG, name: "MAC Aura PXL", categoryId: "wash", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("models", { id: "cbl", organizationId: ORG, name: "Cable 10m", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectLineItems", line("lxb", { modelId: "xb", quantity: 2 }));
    await ctx.db.insert("projectLineItems", line("lcbl", { modelId: "cbl", quantity: 4, sortOrder: 1 }));
  });
}

const lookup = (t: T, value: string, mode: "pick" | "loadout" | "returns" | "lookup" = "pick", orgId = ORG) =>
  t.withIdentity(asUser(orgId)).query(api.smartScan.lookup, { orgId, projectId: "p1", value, mode });

describe("smartScan.lookup", () => {
  test("the pick list shows each item's accessories under it, with their own counts", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("models", { id: "psu", organizationId: ORG, name: "Power lead", createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("projectLineItems", line("lpsu", { modelId: "psu", quantity: 2, isKitChild: true, childKind: "ACCESSORY", parentLineItemId: "lxb", packedQuantity: 1 }));
      await ctx.db.insert("projectLineItems", line("lgone", { modelId: "psu", quantity: 1, isKitChild: true, childKind: "ACCESSORY", parentLineItemId: "lxb", status: "CANCELLED" }));
    });
    const res = await lookup(t, "NOPE");
    const xb = res.pickList.find((r) => r.lineItemId === "lxb");
    expect(xb?.accessories).toEqual([{ lineItemId: "lpsu", name: "Power lead", done: 1, of: 2 }]);
    expect(res.pickList.find((r) => r.lineItemId === "lcbl")?.accessories).toBeUndefined();
    expect(res.pickList.some((r) => r.lineItemId === "lpsu")).toBe(false);
  });

  test("a kit's extras get one row named for the kit", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("kits", { id: "k1", organizationId: ORG, name: "Foh rig", assetTag: "K-1", status: "AVAILABLE", createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectLineItems", line("lkit", { kitId: "k1", quantity: 1, sortOrder: 2 }));
      await ctx.db.insert("projectLineItems", line("lmem", { modelId: "xb", quantity: 1, isKitChild: true, childKind: "KIT", parentLineItemId: "lkit", kitId: "k1" }));
      await ctx.db.insert("projectLineItems", line("lext", { quantity: 1, isKitChild: true, childKind: "ACCESSORY", parentLineItemId: "lkit", description: "Spare clamp" }));
    });
    const res = await lookup(t, "NOPE");
    const extras = res.pickList.find((r) => r.lineItemId === "lkit:extras");
    expect(extras).toMatchObject({ name: "Foh rig extras", done: 0, of: 1 });
    expect(extras?.accessories?.[0]).toMatchObject({ lineItemId: "lext", done: 0, of: 1 });
  });

  test("a free unit of a wanted model packs, with progress and next up", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", asset("a1", "AURA-01", { locationId: "b2" }));
      await ctx.db.insert("assets", asset("a2", "AURA-02", { locationId: "b2" }));
      await ctx.db.insert("bulkAssets", { id: "bk1", organizationId: ORG, modelId: "cbl", assetTag: "CBL", totalQuantity: 50, locationId: "c9", isActive: true, createdAt: NOW, updatedAt: NOW } as never);
    });
    const res = await lookup(t, "AURA-01");
    expect(res.identity).toMatchObject({ tag: "AURA-01", name: "MAC Aura XB", kind: "asset", place: "Warehouse A / B2" });
    expect(res.verdict).toMatchObject({ kind: "pack", lineItemId: "lxb", done: 0, of: 2 });
    expect(res.progress).toMatchObject({ packed: 0, total: 6, toPickLines: 2 });
    expect(res.nextUp.map((r) => r.name)).toEqual(["MAC Aura XB", "Cable 10m"]);
    expect(res.nextUp[0].place).toBe("Warehouse A / B2");
    expect(res.short).toBeNull();
  });

  test("a unit in maintenance is blocked and offers the nearest free unit of the same model", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", asset("a8", "AURA-08", { status: "IN_MAINTENANCE", locationId: "b2" }));
      await ctx.db.insert("assets", asset("a9", "AURA-09", { locationId: "c9" }));
      await ctx.db.insert("assets", asset("a6", "AURA-06", { locationId: "b3" }));
      await ctx.db.insert("assets", asset("a7", "AURA-07", { locationId: "b2", status: "LOST" }));
    });
    const res = await lookup(t, "AURA-08");
    expect(res.verdict.kind).toBe("blocked");
    if (res.verdict.kind !== "blocked") return;
    expect(res.verdict.block.kind).toBe("maintenance");
    expect(res.verdict.wanted).toBe(true);
    // Sibling shelf (B3, same parent) before the cage; the lost unit never.
    expect(res.verdict.swaps.map((s) => s.tag)).toEqual(["AURA-06", "AURA-09"]);
  });

  test("failed test & tag blocks, and a unit already on another job is never a swap", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", asset("a1", "AURA-01"));
      await ctx.db.insert("testTagAssets", { id: "tt1", organizationId: ORG, assetId: "a1", testTagId: "T1", description: "Aura", status: "FAILED", isActive: true, createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("assets", asset("a2", "AURA-02"));
      await ctx.db.insert("projects", { id: "p2", organizationId: ORG, projectNumber: "2342", name: "Tour", status: "CHECKED_OUT", total: 0 });
      await ctx.db.insert("projectLineItems", { ...line("lp2", { modelId: "xb", status: "CHECKED_OUT" }), projectId: "p2", versionId: "v2" });
      await ctx.db.insert("projectLineItemUnits", { id: "u2", organizationId: ORG, lineItemId: "lp2", ordinal: 0, assetId: "a2", quantity: 1, status: "CHECKED_OUT" });
    });
    const res = await lookup(t, "AURA-01");
    expect(res.verdict).toMatchObject({ kind: "blocked", block: { kind: "tt_failed" }, swaps: [] });
  });

  test("another model in the same category is not on the job, and suggests what the job asks for", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", asset("p5", "L-0005", { modelId: "pxl", locationId: "b2" }));
      await ctx.db.insert("assets", asset("a5", "AURA-05", { locationId: "b3" }));
    });
    const res = await lookup(t, "L-0005");
    expect(res.verdict).toMatchObject({
      kind: "not_on_job", reason: "model", asks: "MAC Aura XB",
      suggestion: { tag: "AURA-05", modelName: "MAC Aura XB", place: "Warehouse A / B3" },
    });
  });

  test("a packed unit reads as already packed into its case; Load out offers deploy", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", asset("a1", "AURA-01"));
      await ctx.db.insert("assets", asset("case", "LX-02"));
      await ctx.db.insert("projectLineItems", line("case-li", { isContainerLineItem: true, sortOrder: 9, assetId: "case" }));
      await ctx.db.insert("projectContainers", { id: "c1", organizationId: ORG, projectId: "p1", versionId: V1, lineageId: "c1", kind: "ASSET", assetId: "case", label: "LX-02", lineItemId: "case-li", createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("projectLineItemUnits", { id: "u1", organizationId: ORG, lineItemId: "lxb", ordinal: 0, assetId: "a1", quantity: 1, status: "PREPPED", prepStatus: "PACKED", containerId: "c1" });
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "lxb")).unique();
      await ctx.db.patch(l!._id, { packedQuantity: 1, assignedQuantity: 1, plannedContainerId: "c1" });
    });
    const pick = await lookup(t, "AURA-01");
    expect(pick.verdict).toMatchObject({ kind: "already", state: "packed", caseLabel: "LX-02", done: 1, of: 2 });
    expect(pick.progress.packed).toBe(1);
    expect((await lookup(t, "AURA-01", "loadout")).verdict).toMatchObject({ kind: "deploy", lineName: "MAC Aura XB" });

    // Scanning the case itself shows what is in it and what is still missing.
    const box = await lookup(t, "LX-02");
    expect(box.verdict).toMatchObject({ kind: "case", label: "LX-02", packed: 1, expected: 2 });
    if (box.verdict.kind === "case") expect(box.verdict.rows[0]).toMatchObject({ name: "MAC Aura XB", packed: 1, of: 2, tags: ["AURA-01"] });
  });

  test("short: the job wants more than the stock for its dates", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", asset("a1", "AURA-01"));
    });
    const res = await lookup(t, "AURA-01");
    expect(res.short).toEqual({ modelName: "MAC Aura XB", by: 1 });
  });

  test("an unknown tag is unknown; another org's caller is refused", async () => {
    const t = makeT();
    await seed(t);
    expect((await lookup(t, "NOPE-1")).verdict).toEqual({ kind: "unknown" });
    await expect(lookup(t, "NOPE-1", "pick", OTHER)).rejects.toThrow();
  });
});
