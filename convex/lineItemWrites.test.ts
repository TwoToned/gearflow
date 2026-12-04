// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";

const modules = import.meta.glob("./**/*.ts");
// Mount both components: the rate limiter (enforceBrowserWriteLimit on line-item
// mutations) and the sharded counter (mounted for safety — other convex modules in
// the same test glob need it).
function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
const ORG = "org_1";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const SERVICE = { subject: "gearflow-service", svc: true };
const asUser = (orgId: string) => ({ subject: USER, orgId });
const ACTOR = { userId: USER, userName: "Alice" };
const args = { id: "li1", orgId: ORG, actor: ACTOR, auditId: "log1", now: NOW };

async function member(t: ReturnType<typeof convexTest>, role: string) {
  await t.run(async (ctx) => { await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role }); });
}

/** Default OPEN-tier ("p1") project — #957's lock-tier gates need a project row
 *  to resolve their tier; QUOTED keeps every pre-existing test in this file
 *  ungated (these tests predate #957 and aren't about the lock feature). */
async function seedProject(t: ReturnType<typeof convexTest>, id = "p1") {
  await t.run(async (ctx) => {
    await ctx.db.insert("projects", { liveVersionId: `v-${id}`, id, organizationId: ORG, projectNumber: id.toUpperCase(), name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: `v-${id}`, organizationId: ORG, projectId: id, number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
  });
}

describe("lineItemWrites.removeNative", () => {
  test("member removes a leaf line + its units + DELETE audit", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", description: "Light", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false });
      await ctx.db.insert("projectLineItemUnits", { id: "u1", organizationId: ORG, lineItemId: "li1", assetId: "a1", ordinal: 0 });
    });
    const res = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.removeNative, { ...args, emitSideEffects: true });
    expect(res.projectId).toBe("p1");
    await t.run(async (ctx) => {
      const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first();
      expect(line).toBeNull();
      const units = await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", "li1")).collect();
      expect(units).toHaveLength(0);
      const log = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "log1")).first();
      expect(log?.action).toBe("DELETE");
      expect(log?.entityType).toBe("lineItem");
      // Collab feed folded into the mutation (was a server-tail writeCollabActivityEvent).
      const events = await ctx.db.query("activityEvents").withIndex("by_orgId_entityId_createdAt", (q) => q.eq("orgId", ORG).eq("entityId", "p1")).collect();
      const removed = events.find((e) => e.action === "line_item_removed");
      expect(removed?.summary).toBe("removed Light");
      expect(removed?.targetType).toBe("lineItem");
      expect(removed?.targetId).toBe("li1");
    });
  });

  test("cascade-removes children (+ their units)", async () => {
    const t = makeT();
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", description: "Kit", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "child1", id: "child1", organizationId: ORG, projectId: "p1", parentLineItemId: "li1", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: true, childKind: "KIT" });
      await ctx.db.insert("projectLineItemUnits", { id: "cu1", organizationId: ORG, lineItemId: "child1", assetId: "a2", ordinal: 0 });
    });
    await t.withIdentity(SERVICE).mutation(api.lineItemWrites.removeNative, args);
    await t.run(async (ctx) => {
      const child = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "child1")).first();
      expect(child).toBeNull();
      const cu = await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", "child1")).collect();
      expect(cu).toHaveLength(0);
    });
  });

  test("deletes comment threads (+ comments) and review markers targeting the removed line", async () => {
    const t = makeT();
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", description: "Light", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false });
      const threadId = await ctx.db.insert("commentThreads", {
        orgId: ORG, entityType: "project", entityId: "p1", targetType: "lineItem", targetId: "li1",
        status: "open", isBlocking: true, projectId: "p1", createdBy: USER, createdByName: "Alice", createdAt: NOW, updatedAt: NOW,
      });
      await ctx.db.insert("comments", { orgId: ORG, threadId: threadId as unknown as string, body: "blocked", authorId: USER, authorName: "Alice", authorColor: "#000", createdAt: NOW });
      await ctx.db.insert("reviewMarkers", {
        orgId: ORG, entityType: "project", entityId: "p1", targetType: "lineItem", targetId: "li1",
        status: "needs_review", createdBy: USER, createdByName: "Alice", createdAt: NOW, updatedAt: NOW,
      });
      // A thread on a DIFFERENT line must survive.
      await ctx.db.insert("commentThreads", {
        orgId: ORG, entityType: "project", entityId: "p1", targetType: "lineItem", targetId: "other-line",
        status: "open", isBlocking: true, projectId: "p1", createdBy: USER, createdByName: "Alice", createdAt: NOW, updatedAt: NOW,
      });
    });
    await t.withIdentity(SERVICE).mutation(api.lineItemWrites.removeNative, args);
    await t.run(async (ctx) => {
      const threads = await ctx.db.query("commentThreads").withIndex("by_orgId_targetId", (q) => q.eq("orgId", ORG).eq("targetId", "li1")).collect();
      expect(threads).toHaveLength(0);
      const comments = await ctx.db.query("comments").withIndex("by_orgId_authorId", (q) => q.eq("orgId", ORG).eq("authorId", USER)).collect();
      expect(comments).toHaveLength(0);
      const markers = await ctx.db.query("reviewMarkers").withIndex("by_orgId_targetId", (q) => q.eq("orgId", ORG).eq("targetId", "li1")).collect();
      expect(markers).toHaveLength(0);
      const survivor = await ctx.db.query("commentThreads").withIndex("by_orgId_targetId", (q) => q.eq("orgId", ORG).eq("targetId", "other-line")).collect();
      expect(survivor).toHaveLength(1);
    });
  });

  test("blocks removing a kit child directly (KIT_CHILD)", async () => {
    const t = makeT();
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: true, childKind: "KIT" });
    });
    await expect(t.withIdentity(SERVICE).mutation(api.lineItemWrites.removeNative, args)).rejects.toThrow(/part of a Kit/i);
  });

  test("blocks removing an accessory child directly (ACCESSORY_CHILD)", async () => {
    const t = makeT();
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: true, childKind: "ACCESSORY" });
    });
    await expect(t.withIdentity(SERVICE).mutation(api.lineItemWrites.removeNative, args)).rejects.toThrow(/accessory/i);
  });

  test("a viewer is denied (project:manage_line_items)", async () => {
    const t = makeT();
    await member(t, "viewer");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false });
    });
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.removeNative, args)).rejects.toThrow(/insufficient permissions/i);
  });
});

describe("lineItemWrites.patchNative", () => {
  const pargs = { id: "li1", orgId: ORG, entityName: "Light", allowOverbook: false, actor: ACTOR, auditId: "log1", now: NOW };
  test("member patches fields + UPDATE audit", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", description: "Light", quantity: 1, status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false });
    });
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, { ...pargs, set: { quantity: 3, unitPrice: 50, lineTotal: 150, updatedAt: NOW }, clear: [], emitSideEffects: true });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first();
      expect(li?.quantity).toBe(3);
      expect(li?.unitPrice).toBe(50);
      const log = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "log1")).first();
      expect(log?.action).toBe("UPDATE");
      expect(log?.entityType).toBe("lineItem");
      // Collab feed folded into the mutation, with POST-patch quantity + lineTotal metadata.
      const events = await ctx.db.query("activityEvents").withIndex("by_orgId_entityId_createdAt", (q) => q.eq("orgId", ORG).eq("entityId", "p1")).collect();
      const updated = events.find((e) => e.action === "line_item_updated");
      expect(updated?.summary).toBe("updated Light");
      expect(updated?.targetId).toBe("li1");
      expect(updated?.metadata).toEqual({ quantity: 3, lineTotal: "150" });
    });
  });
  test("clear removes a field", async () => {
    const t = makeT();
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", description: "Light", notes: "x", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false });
    });
    await t.withIdentity(SERVICE).mutation(api.lineItemWrites.patchNative, { ...pargs, set: { updatedAt: NOW }, clear: ["notes"] });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first();
      expect(li?.notes).toBeUndefined();
    });
  });
  test("viewer denied", async () => {
    const t = makeT();
    await member(t, "viewer");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false });
    });
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, { ...pargs, set: { updatedAt: NOW }, clear: [] })).rejects.toThrow(/insufficient permissions/i);
  });
  test("strips structural/lifecycle fields from a client set (injection guard)", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", description: "Light", quantity: 1, status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false });
    });
    // A malicious set tries to cancel the line (drop it from revenue), forge the tree,
    // and spoof a fulfillment counter — alongside a legit quantity edit.
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
      ...pargs,
      set: { quantity: 4, status: "CANCELLED", isKitChild: true, parentLineItemId: "evil", checkedOutQuantity: 999, allocatedRevenue: 1e9, updatedAt: NOW },
      clear: [],
    });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first();
      expect(li?.quantity).toBe(4); // legit field applied
      expect(li?.status).toBe("CONFIRMED"); // structural field stripped
      expect(li?.isKitChild).toBe(false);
      expect(li?.parentLineItemId).toBeUndefined();
      expect(li?.checkedOutQuantity).toBeUndefined();
      expect(li?.allocatedRevenue).toBeUndefined();
    });
  });
  test("rejects a non-finite money field in a patch set", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", quantity: 1, status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, { ...pargs, set: { lineTotal: Number.NaN, updatedAt: NOW }, clear: [] }),
    ).rejects.toThrow();
  });
  test("recomputes lineTotal server-side — a forged value disconnected from unitPrice/quantity is ignored", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", quantity: 1, unitPrice: 10, duration: 1, status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false });
    });
    // Real inputs (unitPrice 10 × quantity 2 × duration 1 = 20) but a forged lineTotal
    // of 999999 — the forged value must be discarded, not written verbatim.
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, { ...pargs, set: { quantity: 2, lineTotal: 999999, updatedAt: NOW }, clear: [] });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first();
      expect(li?.lineTotal).toBe(20);
    });
  });
  test("recompute survives a stale clear:['lineTotal'] alongside pricing inputs (merge-delete must not wipe the recomputed value)", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", quantity: 1, unitPrice: 10, duration: 1, status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false });
    });
    // A payload that both sets a real unitPrice AND (inconsistently/maliciously) asks
    // to clear lineTotal — the clear must be reconciled away, not win, since the line
    // IS priced (10 × 1 × 1 = 10). Also forces the `clear.length > 0` merge-replace path.
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
      ...pargs,
      set: { unitPrice: 10, updatedAt: NOW },
      clear: ["lineTotal", "notes"],
    });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first();
      expect(li?.lineTotal).toBe(10);
    });
  });

  // R-8.6.2 — same lineItemSchema string bounds as addNative, enforced on a patch set.
  test("rejects a description over the 500-char bound in a patch set", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", quantity: 1, status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, { ...pargs, set: { description: "x".repeat(501), updatedAt: NOW }, clear: [] }),
    ).rejects.toThrow(/description/);
  });
  test("rejects a subhireOrderNumber over the 100-char bound in a patch set", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", quantity: 1, status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, { ...pargs, set: { subhireOrderNumber: "x".repeat(101), updatedAt: NOW }, clear: [] }),
    ).rejects.toThrow(/subhireOrderNumber/);
  });
});

describe("lineItemWrites.addCustomNative", () => {
  const cargs = { id: "cust1", organizationId: ORG, projectId: "p1", fields: { description: "Rigging labour", quantity: 1, unitPrice: 200 }, actor: ACTOR, auditId: "log1", now: NOW };
  test("member adds a custom line (sortOrder computed) + CREATE audit", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "existing", id: "existing", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false, sortOrder: 4 });
    });
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, { ...cargs, emitSideEffects: true });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "cust1")).first();
      expect(li?.isCustomItem).toBe(true);
      expect(li?.sortOrder).toBe(5); // max(4)+1
      expect(li?.description).toBe("Rigging labour");
      const log = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "log1")).first();
      expect(log?.action).toBe("CREATE");
      // Collab feed folded into the mutation.
      const events = await ctx.db.query("activityEvents").withIndex("by_orgId_entityId_createdAt", (q) => q.eq("orgId", ORG).eq("entityId", "p1")).collect();
      const added = events.find((e) => e.action === "custom_item_added");
      expect(added?.summary).toBe('added custom item "Rigging labour"');
      expect(added?.targetId).toBe("cust1");
    });
  });
  test("viewer denied", async () => {
    const t = makeT();
    await member(t, "viewer");
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, cargs)).rejects.toThrow(/insufficient permissions/i);
  });

  test("rejects non-finite / out-of-range money (would poison recalc)", async () => {
    const t = makeT();
    await member(t, "member");
    const bad = async (fields: Record<string, unknown>) =>
      expect(
        t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, { ...cargs, fields: { description: "x", quantity: 1, ...fields } }),
      ).rejects.toThrow();
    await bad({ unitPrice: Number.NaN });
    await bad({ lineTotal: Number.POSITIVE_INFINITY });
    await bad({ unitPrice: -5 });
    await bad({ quantity: 0 });
    await bad({ quantity: 1.5 });
    await bad({ duration: 99999 });
    // Nothing was inserted.
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "cust1")).first();
      expect(li).toBeNull();
    });
  });
  test("recomputes lineTotal server-side — a forged value is ignored (unitPrice 200 × qty 1 = 200, not 999999)", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, {
      ...cargs,
      fields: { ...cargs.fields, lineTotal: 999999 },
    });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "cust1")).first();
      expect(li?.lineTotal).toBe(200);
    });
  });

  // R-8.6.2 — customLineItemSchema string-length bounds (description 1-200, notes
  // max 500), mirrored server-side for a direct-mutation caller.
  test("rejects a description over the 200-char bound", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, {
        ...cargs, fields: { ...cargs.fields, description: "x".repeat(201) },
      }),
    ).rejects.toThrow(/description/);
  });
  test("rejects an empty description (min 1)", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, {
        ...cargs, fields: { ...cargs.fields, description: "" },
      }),
    ).rejects.toThrow(/description/);
  });
  test("rejects notes over the 500-char bound", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, {
        ...cargs, fields: { ...cargs.fields, notes: "x".repeat(501) },
      }),
    ).rejects.toThrow(/notes/);
  });
});

describe("lineItemWrites.addNative", () => {
  const aargs = { id: "new1", organizationId: ORG, projectId: "p1", fields: { type: "EQUIPMENT" as const, description: "PAR Can", quantity: 2, unitPrice: 15 }, includeAccessories: false, allowOverbook: false, actor: ACTOR, auditId: "log1", now: NOW };
  test("member adds an inventory line (sortOrder in-mutation) + CREATE audit", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "e", id: "e", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false, sortOrder: 2 });
    });
    const res = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, aargs);
    expect(res.sortOrder).toBe(3);
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "new1")).first();
      expect(li?.description).toBe("PAR Can");
      expect(li?.status).toBe("CONFIRMED");
      const log = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "log1")).first();
      expect(log?.action).toBe("CREATE");
      expect(log?.entityType).toBe("lineItem");
    });
  });
  test("viewer denied", async () => {
    const t = makeT();
    await member(t, "viewer");
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, aargs)).rejects.toThrow(/insufficient permissions/i);
  });
  test("recomputes lineTotal server-side — a forged value is ignored (unitPrice 15 × qty 2 = 30, not 999999)", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, {
      ...aargs,
      fields: { ...aargs.fields, lineTotal: 999999 },
    });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "new1")).first();
      expect(li?.lineTotal).toBe(30);
    });
  });

  // R-8.6.2 — lineItemSchema string-length bounds (description max 500,
  // subhireOrderNumber max 100), mirrored server-side via assertLineItemFields.
  test("rejects a description over the 500-char bound", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, {
        ...aargs, fields: { ...aargs.fields, description: "x".repeat(501) },
      }),
    ).rejects.toThrow(/description/);
  });
  test("rejects a subhireOrderNumber over the 100-char bound", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, {
        ...aargs, fields: { ...aargs.fields, subhireOrderNumber: "x".repeat(101) },
      }),
    ).rejects.toThrow(/subhireOrderNumber/);
  });
});

describe("lineItemWrites.addNative availability enforcement", () => {
  const DAY = 86_400_000;
  const enfArgs = (fields: { modelId?: string; assetId?: string; quantity: number }, over = false) => ({
    id: "nx", organizationId: ORG, projectId: "p1",
    fields: { type: "EQUIPMENT" as const, ...fields },
    includeAccessories: false, allowOverbook: over,
    actor: ACTOR, auditId: "log1", now: NOW,
  });

  // A SERIALIZED model with `n` active AVAILABLE assets, a project, and an existing
  // booking on THIS project (dateless → only this-project bookings count).
  async function seedModelStock(t: ReturnType<typeof makeT>, n: number, bookedQty: number, dates?: { s: number; e: number }) {
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false, ...(dates ? { rentalStartDate: dates.s, rentalEndDate: dates.e } : {}) });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED" });
      for (let i = 0; i < n; i++) {
        await ctx.db.insert("assets", { id: `a${i}`, organizationId: ORG, modelId: "m1", assetTag: `A-${i}`, status: "AVAILABLE", isActive: true });
      }
      if (bookedQty > 0) {
        await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "lx", id: "lx", organizationId: ORG, projectId: "p1", modelId: "m1", type: "EQUIPMENT", quantity: bookedQty, status: "CONFIRMED", isKitChild: false });
      }
    });
  }

  test("model path throws INSUFFICIENT_STOCK when qty exceeds available", async () => {
    const t = makeT();
    await seedModelStock(t, 3, 3); // 3 stock, 3 already booked on this project → 0 free
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, enfArgs({ modelId: "m1", quantity: 1 })),
    ).rejects.toThrow(/Only 0 of 1 requested are free/);
  });

  test("model path SUCCEEDS with allowOverbook:true (enforcement bypassed)", async () => {
    const t = makeT();
    await seedModelStock(t, 3, 3);
    const res = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, enfArgs({ modelId: "m1", quantity: 1 }, true));
    expect(res.id).toBe("nx");
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "nx")).first();
      expect(li?.quantity).toBe(1);
    });
  });

  test("model path allows a qty that exactly fills free stock (boundary)", async () => {
    const t = makeT();
    await seedModelStock(t, 3, 1); // 3 stock, 1 booked → 2 free
    const res = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, enfArgs({ modelId: "m1", quantity: 2 }));
    expect(res.id).toBe("nx");
  });

  test("asset path throws ASSET_IN_KIT (precedence: beats a RETIRED status)", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED" });
      // Asset is BOTH kit-owned AND retired — the kit guard must win (runs first).
      await ctx.db.insert("assets", { id: "ak", organizationId: ORG, modelId: "m1", assetTag: "A-K", status: "RETIRED", isActive: true, kitId: "k1" });
      await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-9", name: "L", status: "AVAILABLE", condition: "GOOD", isActive: true });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, enfArgs({ modelId: "m1", assetId: "ak", quantity: 1 })),
    ).rejects.toThrow(/Kit KIT-9/);
  });

  test("asset path throws ASSET_DOUBLE_BOOKED on a dated overlap (via a line booking)", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false, rentalStartDate: NOW, rentalEndDate: NOW + 5 * DAY });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projects", { liveVersionId: "v-p2", id: "p2", organizationId: ORG, projectNumber: "P2", name: "Festival", status: "CONFIRMED", isTemplate: false, rentalStartDate: NOW + DAY, rentalEndDate: NOW + 3 * DAY });
    await ctx.db.insert("projectVersions", { id: "v-p2", organizationId: ORG, projectId: "p2", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED" });
      await ctx.db.insert("assets", { id: "a2", organizationId: ORG, modelId: "m1", assetTag: "A-2", status: "AVAILABLE", isActive: true });
      // A2 already booked on the overlapping project P2 via a legacy line.assetId row.
      await ctx.db.insert("projectLineItems", { versionId: "v-p2", lineageId: "lp2", id: "lp2", organizationId: ORG, projectId: "p2", modelId: "m1", assetId: "a2", type: "EQUIPMENT", quantity: 1, status: "CONFIRMED", isKitChild: false });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, enfArgs({ modelId: "m1", assetId: "a2", quantity: 1 })),
    ).rejects.toThrow(/booked on P2 — Festival during those dates/);
  });

  test("asset path throws ASSET_UNAVAILABLE for a RETIRED asset (not kit, not double-booked)", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED" });
      await ctx.db.insert("assets", { id: "a3", organizationId: ORG, modelId: "m1", assetTag: "A-3", status: "RETIRED", isActive: true });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, enfArgs({ modelId: "m1", assetId: "a3", quantity: 1 })),
    ).rejects.toThrow(/marked retired/);
  });
});

describe("lineItemWrites.patchNative availability enforcement", () => {
  const pargs = { id: "li1", orgId: ORG, entityName: "Light", allowOverbook: false, actor: ACTOR, auditId: "log1", now: NOW };
  // Dateless project, SERIALIZED model with 3 active assets, one existing line (li1)
  // on the project booking `oldQty` of the model.
  async function seed(t: ReturnType<typeof makeT>, oldQty: number) {
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED" });
      for (let i = 0; i < 3; i++) {
        await ctx.db.insert("assets", { id: `a${i}`, organizationId: ORG, modelId: "m1", assetTag: `A-${i}`, status: "AVAILABLE", isActive: true });
      }
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", modelId: "m1", type: "EQUIPMENT", quantity: oldQty, status: "CONFIRMED", isKitChild: false });
    });
  }

  test("throws on a qty increase that exceeds available (delta > free)", async () => {
    const t = makeT();
    await seed(t, 1); // 3 stock, this line booked 1 → 2 free; delta 5-1=4 > 2
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, { ...pargs, set: { quantity: 5, updatedAt: NOW }, clear: [] }),
    ).rejects.toThrow(/Only 2 of 4 requested are free/);
  });

  test("allows a resize that exactly fills stock (boundary: delta == free)", async () => {
    const t = makeT();
    await seed(t, 1); // 3 stock, 1 booked → 2 free; delta 3-1=2 == 2 → allowed
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, { ...pargs, set: { quantity: 3, updatedAt: NOW }, clear: [] });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first();
      expect(li?.quantity).toBe(3);
    });
  });

  test("allows a qty DECREASE without an availability check", async () => {
    const t = makeT();
    await seed(t, 3); // decrease 3 → 1: gate is newQty > currentQty, so it's skipped
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, { ...pargs, set: { quantity: 1, updatedAt: NOW }, clear: [] });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first();
      expect(li?.quantity).toBe(1);
    });
  });

  test("qty increase SUCCEEDS with allowOverbook:true", async () => {
    const t = makeT();
    await seed(t, 1);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, { ...pargs, allowOverbook: true, set: { quantity: 9, updatedAt: NOW }, clear: [] });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first();
      expect(li?.quantity).toBe(9);
    });
  });

  test("model CHANGE compares FULL newQty (not delta) against the new model", async () => {
    const t = makeT();
    await seed(t, 1); // line is on m1 (3 stock)
    await t.run(async (ctx) => {
      // A second model with only 2 stock; the line is NOT booked against it.
      await ctx.db.insert("models", { id: "m2", organizationId: ORG, name: "Fresnel", assetType: "SERIALIZED" });
      for (let i = 0; i < 2; i++) await ctx.db.insert("assets", { id: `b${i}`, organizationId: ORG, modelId: "m2", assetTag: `B-${i}`, status: "AVAILABLE", isActive: true });
    });
    // Switch to m2 and request 3 — m2 has 2 free, line not in m2's booked → full 3 > 2 → throw.
    // (A delta check 3-1=2 would have WRONGLY allowed it.)
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, { ...pargs, set: { quantity: 3, modelId: "m2", updatedAt: NOW }, clear: [] }),
    ).rejects.toThrow(/Only 2 of 3 requested are free/);
  });

  test("CLEARING modelId skips enforcement (converting to a custom line)", async () => {
    const t = makeT();
    await seed(t, 3); // fully booked on m1
    // Clear modelId + bump qty: the server skips enforcement when there's no model, so must we.
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, { ...pargs, set: { quantity: 8, updatedAt: NOW }, clear: ["modelId"] });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first();
      expect(li?.quantity).toBe(8);
      expect(li?.modelId).toBeUndefined();
    });
  });
});

describe("lineItemWrites availability org-isolation", () => {
  test("a cross-org asset sharing the modelId does NOT inflate available stock", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED" });
      // Our org: exactly 1 active asset for the model.
      await ctx.db.insert("assets", { id: "mine", organizationId: ORG, modelId: "m1", assetTag: "A-0", status: "AVAILABLE", isActive: true });
      // ANOTHER org: an asset with the SAME modelId (by_modelId is global). Must not count.
      await ctx.db.insert("assets", { id: "theirs", organizationId: "org_other", modelId: "m1", assetTag: "X-0", status: "AVAILABLE", isActive: true });
    });
    // Adding qty 2 must fail — only 1 unit is ours, despite 2 assets sharing the modelId.
    const aargs = { id: "new1", organizationId: ORG, projectId: "p1", fields: { type: "EQUIPMENT" as const, modelId: "m1", description: "PAR", quantity: 2 }, includeAccessories: false, allowOverbook: false, actor: ACTOR, auditId: "log1", now: NOW };
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, aargs),
    ).rejects.toThrow(/Only 1 of 2 requested are free/);
  });
});

describe("lineItemWrites.addKitNative", () => {
  const kargs = { id: "kl1", organizationId: ORG, projectId: "p1", kitId: "k1", pricingMode: "KIT_PRICE" as const, unitPrice: 500, kitLabel: "KIT-1 - Lighting", emitActivity: true, actor: ACTOR, auditId: "log1", now: NOW };
  test("member adds a kit (parent + member child lines) + CREATE audit", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Lighting", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "A-1", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", addedById: USER });
    });
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addKitNative, kargs);
    await t.run(async (ctx) => {
      const parent = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "kl1")).first();
      expect(parent?.kitId).toBe("k1");
      expect(parent?.isKitChild).toBeUndefined();
      const children = await ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "kl1")).collect();
      expect(children).toHaveLength(1); // the serialized member
      expect(children[0].assetId).toBe("a1");
      const log = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "log1")).first();
      expect(log?.action).toBe("CREATE");
      expect(log?.kitId).toBe("k1");
      // Collab feed folded into the mutation — one member → "1 item".
      const events = await ctx.db.query("activityEvents").withIndex("by_orgId_entityId_createdAt", (q) => q.eq("orgId", ORG).eq("entityId", "p1")).collect();
      const added = events.find((e) => e.action === "kit_added");
      expect(added?.summary).toBe('added kit "KIT-1 - Lighting" (1 item)');
      expect(added?.targetId).toBe("kl1");
    });
  });
  test("emitActivity:false suppresses the kit_added collab event", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Lighting", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    });
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addKitNative, { ...kargs, emitActivity: false });
    await t.run(async (ctx) => {
      const events = await ctx.db.query("activityEvents").withIndex("by_orgId_entityId_createdAt", (q) => q.eq("orgId", ORG).eq("entityId", "p1")).collect();
      expect(events.find((e) => e.action === "kit_added")).toBeUndefined();
      // The CREATE audit still fires (only the collab feed is gated).
      const log = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "log1")).first();
      expect(log?.action).toBe("CREATE");
    });
  });
  test("viewer denied", async () => {
    const t = makeT();
    await member(t, "viewer");
    await t.run(async (ctx) => { await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "L", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW }); });
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addKitNative, kargs)).rejects.toThrow(/insufficient permissions/i);
  });

  test("rejects a non-finite unitPrice (would poison recalc to NaN)", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => { await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "L", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW }); });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addKitNative, { ...kargs, unitPrice: Number.NaN }),
    ).rejects.toThrow();
    await t.run(async (ctx) => {
      const parent = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "kl1")).first();
      expect(parent).toBeNull(); // nothing inserted
    });
  });

  test("throws KIT_UNAVAILABLE when the kit is IN_MAINTENANCE (unconditional)", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Lighting", status: "IN_MAINTENANCE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addKitNative, kargs),
    ).rejects.toThrow(/KIT-1 is in maintenance/i);
  });

  // D75 (UX Phase 14): the gate reads the DERIVED kit state (convex/lib/kitState.ts), never the stored
  // INCOMPLETE. A kit with a LOST member blocks even though its stored status is AVAILABLE; a legacy
  // stored INCOMPLETE with every member present no longer blocks.
  async function seedKitWithMember(t: ReturnType<typeof makeT>, kitStatus: "AVAILABLE" | "INCOMPLETE", memberStatus: "AVAILABLE" | "LOST") {
    await t.run(async (ctx) => {
      await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Lighting", status: kitStatus, condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "PAR-1", status: memberStatus, isActive: true });
      await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", addedById: "u1" });
    });
  }

  test("D75: a kit with a LOST member is Incomplete and cannot be added, though its stored status is AVAILABLE", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await seedKitWithMember(t, "AVAILABLE", "LOST");
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addKitNative, kargs)).rejects.toThrow(/KIT-1 is incomplete/i);
  });

  test("D75: a legacy stored INCOMPLETE kit blocks even with every member present (only Mark complete clears it)", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await seedKitWithMember(t, "INCOMPLETE", "AVAILABLE");
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addKitNative, kargs)).rejects.toThrow(/KIT-1 is incomplete/i);
  });

  test("D75: a mixed kit stays blocked after its LOST asset is set back to AVAILABLE, until Mark complete", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    // The MISSING return left the marker AND a LOST member; the asset is later found.
    await seedKitWithMember(t, "INCOMPLETE", "LOST");
    await t.run(async (ctx) => {
      const a = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a1")).first();
      await ctx.db.patch(a!._id, { status: "AVAILABLE" });
    });
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addKitNative, kargs)).rejects.toThrow(/KIT-1 is incomplete/i);
    // A plain member may book but not edit kits: someone with kit:update does Mark complete.
    await t.run(async (ctx) => {
      const m = await ctx.db.query("members").first();
      await ctx.db.patch(m!._id, { role: "owner" });
    });
    await t.withIdentity(asUser(ORG)).mutation(api.kitWrites.markCompleteNative, { orgId: ORG, id: "k1", auditId: "mc1", now: NOW, actor: { userId: "user_1", userName: "A" } });
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addKitNative, kargs)).resolves.toBeDefined();
  });

  test("D75: a bulk-only kit returned MISSING (stored INCOMPLETE, bulk total untouched) cannot be booked", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Cables", status: "INCOMPLETE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("bulkAssets", { id: "b1", organizationId: ORG, modelId: "m1", assetTag: "XLR", totalQuantity: 10, isActive: true } as never);
      await ctx.db.insert("kitBulkItems", { id: "kb1", organizationId: ORG, kitId: "k1", bulkAssetId: "b1", quantity: 4, addedById: "u1" } as never);
    });
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addKitNative, kargs)).rejects.toThrow(/KIT-1 is incomplete/i);
  });

  test("throws KIT_DOUBLE_BOOKED on a dated overlap with another project", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Lighting", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      // Target project (dated).
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false, rentalStartDate: NOW, rentalEndDate: NOW + 86_400_000 });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      // Another overlapping project already has the kit booked (parent line).
      await ctx.db.insert("projects", { liveVersionId: "v-p2", id: "p2", organizationId: ORG, projectNumber: "P2", name: "Other", status: "CONFIRMED", isTemplate: false, rentalStartDate: NOW, rentalEndDate: NOW + 86_400_000 });
    await ctx.db.insert("projectVersions", { id: "v-p2", organizationId: ORG, projectId: "p2", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p2", lineageId: "kl0", id: "kl0", organizationId: ORG, projectId: "p2", kitId: "k1", type: "EQUIPMENT", status: "CONFIRMED", isKitChild: false });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addKitNative, kargs),
    ).rejects.toThrow(/KIT-1 is on P2/i);
  });
});

describe("lineItemWrites — discount entry mode (#1012)", () => {
  // `discount` stays the resolved flat dollar amount everywhere; `discountMode`
  // records how it was ENTERED so quote/invoice PDFs can print "-15%" instead of
  // "-$150.00". These lock in that the mode actually LANDS (it used to be
  // consumed and thrown away) and that it never outlives the amount it describes.

  test("patchManyNative stores the mode alongside the resolved % amount", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "l1",
        id: "l1", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT",
        isKitChild: false, unitPrice: 100, quantity: 2, duration: 1,
      });
    });
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchManyNative, {
      ids: ["l1"], orgId: ORG, patch: { discount: { mode: "%", value: 15 } },
      actor: ACTOR, auditId: "log1", now: NOW,
    });
    await t.run(async (ctx) => {
      const l1 = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "l1")).first();
      expect(l1?.discount).toBe(30); // 15% of the 200.00 gross, resolved server-side
      expect(l1?.discountMode).toBe("%");
    });
  });

  test("patchManyNative clears the mode when the discount is cleared", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "l1",
        id: "l1", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT",
        isKitChild: false, unitPrice: 100, quantity: 2, duration: 1, discount: 30, discountMode: "%",
      });
    });
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchManyNative, {
      ids: ["l1"], orgId: ORG, patch: { discount: null },
      actor: ACTOR, auditId: "log1", now: NOW,
    });
    await t.run(async (ctx) => {
      const l1 = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "l1")).first();
      expect(l1?.discount).toBeUndefined();
      // A stale "%" hanging off no amount would print a phantom percentage.
      expect(l1?.discountMode).toBeUndefined();
    });
  });

  test("patchManyNative rejects a mode that isn't one of the two literals", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "l1",
        id: "l1", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT",
        isKitChild: false, unitPrice: 100, quantity: 1, duration: 1,
      });
    });
    // `mode` is a bare v.string() in this mutation's arg shape, so the literal
    // check has to be explicit — a browser-direct caller could otherwise write
    // arbitrary text into the column and break the PDF's mode switch.
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchManyNative, {
        ids: ["l1"], orgId: ORG, patch: { discount: { mode: "pct", value: 15 } },
        actor: ACTOR, auditId: "log1", now: NOW,
      }),
    ).rejects.toThrow(/Discount mode/i);
  });

  test("patchNative clears the mode whenever the amount is cleared", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1",
        id: "li1", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT",
        isKitChild: false, unitPrice: 100, quantity: 1, duration: 1, discount: 15, discountMode: "%",
      });
    });
    // The client only asked to clear `discount`; the server keeps the pair in step.
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
      ...args, set: { quantity: 1 }, clear: ["discount"], entityName: "Light", allowOverbook: false,
    });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first();
      expect(li?.discount).toBeUndefined();
      expect(li?.discountMode).toBeUndefined();
    });
  });

  test("patchNative rejects a bogus mode smuggled through the `set: v.any()` surface", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1",
        id: "li1", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT",
        isKitChild: false, unitPrice: 100, quantity: 1, duration: 1,
      });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
        ...args, set: { discount: 10, discountMode: "EUR" }, clear: [], entityName: "Light", allowOverbook: false,
      }),
    ).rejects.toThrow(/Discount mode/i);
  });

  test("addCustomNative persists the mode with the line", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, {
      id: "li1", organizationId: ORG, projectId: "p1",
      fields: { description: "Rigging", quantity: 1, unitPrice: 500, duration: 1, discount: 50, discountMode: "%" },
      actor: ACTOR, auditId: "log1", now: NOW,
    });
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first();
      expect(li?.discount).toBe(50);
      expect(li?.discountMode).toBe("%");
    });
  });
});

describe("lineItemWrites bulk-size cap", () => {
  // Array size, not per-item body, so build cheap oversized arrays inline.
  const bigIds = Array.from({ length: 501 }, (_, i) => `id-${i}`);

  test("removeManyNative rejects an oversized ids array (DoS amplification guard)", async () => {
    const t = makeT();
    await member(t, "member");
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.removeManyNative, { ids: bigIds, orgId: ORG, actor: ACTOR, auditId: "log1", now: NOW }),
    ).rejects.toThrow(/exceeds the 500-item limit/i);
  });

  test("patchManyNative rejects an oversized ids array", async () => {
    const t = makeT();
    await member(t, "member");
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchManyNative, { ids: bigIds, orgId: ORG, patch: {}, actor: ACTOR, auditId: "log1", now: NOW }),
    ).rejects.toThrow(/exceeds the 500-item limit/i);
  });

  test("reorderNative rejects an oversized items array", async () => {
    const t = makeT();
    await member(t, "member");
    const items = bigIds.map((id, i) => ({ id, sortOrder: i }));
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.reorderNative, { orgId: ORG, items, now: NOW }),
    ).rejects.toThrow(/exceeds the 500-item limit/i);
  });
});

describe("lineItemWrites.reorderNative", () => {
  test("member reorders lines (sortOrder/groupName) + org-scoped", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "l1", id: "l1", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false, sortOrder: 0 });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "l2", id: "l2", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false, sortOrder: 1 });
      await ctx.db.insert("projectLineItems", { versionId: "v-p9", lineageId: "lOther", id: "lOther", organizationId: "org_other", projectId: "p9", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false, sortOrder: 5 });
    });
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.reorderNative, { orgId: ORG, items: [{ id: "l2", sortOrder: 0 }, { id: "l1", sortOrder: 1, groupName: "Stage" }, { id: "lOther", sortOrder: 0 }], now: NOW });
    await t.run(async (ctx) => {
      const l1 = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "l1")).first();
      const l2 = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "l2")).first();
      const other = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "lOther")).first();
      expect(l1?.sortOrder).toBe(1);
      expect(l1?.groupName).toBe("Stage");
      expect(l2?.sortOrder).toBe(0);
      expect(other?.sortOrder).toBe(5); // cross-org row untouched
    });
  });
  test("viewer denied", async () => {
    const t = makeT();
    await member(t, "viewer");
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.reorderNative, { orgId: ORG, items: [], now: NOW })).rejects.toThrow(/insufficient permissions/i);
  });

  // #1230: reorderNative is structural — never gated by the pricing lock, so
  // it succeeds on an ON_SITE project with no justification argument.
  test("succeeds on an ON_SITE project — structural, never gated", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "ON_SITE", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "l1", id: "l1", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false, sortOrder: 0 });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "l2", id: "l2", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false, sortOrder: 1 });
    });
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.reorderNative, {
      orgId: ORG, items: [{ id: "l2", sortOrder: 0 }, { id: "l1", sortOrder: 1 }], now: NOW,
    });
    await t.run(async (ctx) => {
      const l2 = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "l2")).first();
      expect(l2?.sortOrder).toBe(0);
    });
  });
});

describe("lineItemWrites.addLineItemSmartNative", () => {
  const smartArgs = (
    fields: Record<string, unknown>,
    opts?: { over?: boolean; sep?: boolean; acc?: boolean; id?: string },
  ) => ({
    id: opts?.id ?? "sm1",
    organizationId: ORG,
    projectId: "p1",
    fields: { type: "EQUIPMENT" as const, quantity: 1, pricingType: "PER_DAY" as const, ...fields },
    allowOverbook: opts?.over ?? false,
    forceSeparate: opts?.sep ?? false,
    includeAccessories: opts?.acc ?? false,
    actor: ACTOR,
    auditId: "log1",
    // The new app passes this so the mutation emits the folded collab/webhook side
    // effects; the collab/webhook assertions below depend on it firing.
    emitSideEffects: true,
    now: NOW,
  });

  const seedProjectModel = async (
    t: ReturnType<typeof makeT>,
    modelExtra: Record<string, unknown> = {},
    projExtra: Record<string, unknown> = {},
  ) => {
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, taxRate: 10, discountPercent: 0, liveVersionId: "v1", ...projExtra });
      await ctx.db.insert("projectVersions", { id: "v1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED", ...modelExtra });
    });
  };

  test("auto-pricing: model-backed line, no manual price → blended per-unit charge, duration pinned to 1, priceBreakdown stored (#943)", async () => {
    const t = makeT();
    // 7-day rental window, dailyRate 20 / weeklyRate 100 -> exactly 1 week, no cap.
    await seedProjectModel(t, { dailyRate: 20, weeklyRate: 100 }, { rentalStartDate: NOW, rentalEndDate: NOW + 6 * 86_400_000 });
    const res = await t.withIdentity(asUser(ORG)).mutation(
      api.lineItemWrites.addLineItemSmartNative,
      smartArgs({ modelId: "m1", quantity: 2 }, { over: true }),
    );
    expect(res.merged).toBe(false);
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "sm1")).first();
      expect(li?.unitPrice).toBe(100); // blended: 1 wk @ $100
      expect(li?.duration).toBe(1); // pinned — the blended charge bakes in the whole window
      expect(li?.lineTotal).toBe(200); // 100 × 2 × 1
      expect(JSON.parse(li!.priceBreakdown!)).toEqual({ weeks: 1, days: 0, weeklyRate: 100, dailyRate: 20, capped: false });
      // Collab feed folded into the mutation (insert path).
      const events = await ctx.db.query("activityEvents").withIndex("by_orgId_entityId_createdAt", (q) => q.eq("orgId", ORG).eq("entityId", "p1")).collect();
      const added = events.find((e) => e.action === "line_item_added");
      expect(added?.targetId).toBe("sm1");
      expect(added?.summary).toBe("added a line item"); // no description → fallback
    });
  });

  test("auto-pricing: best-price capping engages when the remainder days cost more than a whole week", async () => {
    const t = makeT();
    // 6-day window: 6 × $20 daily (120) > 1 × $100 weekly -> capped to 1 wk.
    await seedProjectModel(t, { dailyRate: 20, weeklyRate: 100 }, { rentalStartDate: NOW, rentalEndDate: NOW + 5 * 86_400_000 });
    await t.withIdentity(asUser(ORG)).mutation(
      api.lineItemWrites.addLineItemSmartNative,
      smartArgs({ modelId: "m1", quantity: 1 }, { over: true }),
    );
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "sm1")).first();
      expect(li?.unitPrice).toBe(100);
      expect(li?.duration).toBe(1);
      expect(JSON.parse(li!.priceBreakdown!)).toEqual({ weeks: 1, days: 0, weeklyRate: 100, dailyRate: 20, capped: true });
    });
  });

  test("auto-pricing: PER_WEEK pricingType now auto-prices too (previously a silent hole — #943 removes the PER_DAY gate)", async () => {
    const t = makeT();
    // No dates -> defaults to 1 chargeable day. No weeklyRate -> plain daily charge.
    await seedProjectModel(t, { dailyRate: 20 });
    await t.withIdentity(asUser(ORG)).mutation(
      api.lineItemWrites.addLineItemSmartNative,
      smartArgs({ modelId: "m1", quantity: 2, pricingType: "PER_WEEK" }, { over: true }),
    );
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "sm1")).first();
      expect(li?.unitPrice).toBe(20); // previously would have stayed unpriced (null)
      expect(li?.lineTotal).toBe(40); // 20 × 2 × 1
    });
  });

  test("manual price is kept (no auto-pricing)", async () => {
    const t = makeT();
    await seedProjectModel(t, { dailyRate: 20 }, { rentalStartDate: NOW, rentalEndDate: NOW + 2 * 86_400_000 });
    await t.withIdentity(asUser(ORG)).mutation(
      api.lineItemWrites.addLineItemSmartNative,
      smartArgs({ modelId: "m1", quantity: 2, unitPrice: 15, duration: 1 }, { over: true }),
    );
    await t.run(async (ctx) => {
      const li = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "sm1")).first();
      expect(li?.unitPrice).toBe(15); // manual kept, not auto-derived
      expect(li?.duration).toBe(1);
      expect(li?.lineTotal).toBe(30); // 15 × 2 × 1
      expect(li?.priceBreakdown).toBeUndefined(); // never auto-priced -> no breakdown
    });
  });

  test("merge-dedup: same model/group/category merges quantity + recomputes lineTotal + joins notes", async () => {
    const t = makeT();
    await seedProjectModel(t, { dailyRate: 20 });
    await t.run(async (ctx) => {
      await ctx.db.insert("projectGroups", { versionId: "v-p1", lineageId: "g1", id: "g1", organizationId: ORG, projectId: "p1", title: "Stage", suggestedPrice: 0, sortOrder: 0 });
      await ctx.db.insert("projectLineItems", { id: "ex", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "ex", modelId: "m1", type: "EQUIPMENT", quantity: 2, unitPrice: 10, duration: 1, groupId: "g1", status: "CONFIRMED", isKitChild: false, notes: "first" });
    });
    const res = await t.withIdentity(asUser(ORG)).mutation(
      api.lineItemWrites.addLineItemSmartNative,
      smartArgs({ modelId: "m1", quantity: 3, groupId: "g1", notes: "second" }, { over: true }),
    );
    expect(res.merged).toBe(true);
    expect(res.id).toBe("ex");
    await t.run(async (ctx) => {
      const lines = (await ctx.db.query("projectLineItems").withIndex("by_versionId", (q) => q.eq("versionId", "v1")).collect()).filter((l) => l.modelId === "m1");
      expect(lines).toHaveLength(1); // merged, no new row
      const ex = lines[0];
      expect(ex.quantity).toBe(5); // 2 + 3
      expect(ex.lineTotal).toBe(50); // 10 × 5 × 1
      expect(ex.notes).toBe("first; second");
      // No sm1 row was inserted.
      const sm = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "sm1")).first();
      expect(sm).toBeNull();
      // Collab feed folded into the mutation — merge path emits line_item_added on the
      // EXISTING line id (parity with the server, which read back existing.id).
      const events = await ctx.db.query("activityEvents").withIndex("by_orgId_entityId_createdAt", (q) => q.eq("orgId", ORG).eq("entityId", "p1")).collect();
      const added = events.find((e) => e.action === "line_item_added");
      expect(added?.targetId).toBe("ex");
    });
  });

  test("webhook: line_item.added is enqueued to an active subscription (insert path)", async () => {
    const t = makeT();
    await seedProjectModel(t, { dailyRate: 20 });
    await t.run(async (ctx) => {
      // An active endpoint subscribed to line_item.added.
      await ctx.db.insert("webhooks", { id: "wh1", organizationId: ORG, description: "Zapier", url: "https://example.test/hook", events: JSON.stringify(["line_item.added"]), secret: "s", isActive: true, createdById: USER, createdAt: NOW, updatedAt: NOW });
    });
    await t.withIdentity(asUser(ORG)).mutation(
      api.lineItemWrites.addLineItemSmartNative,
      smartArgs({ modelId: "m1", quantity: 2, description: "PAR Can" }, { over: true }),
    );
    await t.run(async (ctx) => {
      const deliveries = await ctx.db.query("webhookDeliveries").withIndex("by_organizationId", (q) => q.eq("organizationId", ORG)).collect();
      expect(deliveries).toHaveLength(1);
      expect(deliveries[0].event).toBe("line_item.added");
      expect(deliveries[0].status).toBe("PENDING");
      const payload = JSON.parse(deliveries[0].payload);
      expect(payload).toMatchObject({ projectId: "p1", lineItemId: "sm1", modelId: "m1", quantity: 2, type: "EQUIPMENT", description: "PAR Can" });
    });
  });

  test("webhook: nothing enqueued when no active subscription matches", async () => {
    const t = makeT();
    await seedProjectModel(t, { dailyRate: 20 });
    await t.withIdentity(asUser(ORG)).mutation(
      api.lineItemWrites.addLineItemSmartNative,
      smartArgs({ modelId: "m1", quantity: 1 }, { over: true }),
    );
    await t.run(async (ctx) => {
      const deliveries = await ctx.db.query("webhookDeliveries").withIndex("by_organizationId", (q) => q.eq("organizationId", ORG)).collect();
      expect(deliveries).toHaveLength(0);
    });
  });

  test("forceSeparate: inserts a new row instead of merging", async () => {
    const t = makeT();
    await seedProjectModel(t, { dailyRate: 20 });
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", { id: "ex", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "ex", modelId: "m1", type: "EQUIPMENT", quantity: 2, unitPrice: 10, duration: 1, status: "CONFIRMED", isKitChild: false });
    });
    const res = await t.withIdentity(asUser(ORG)).mutation(
      api.lineItemWrites.addLineItemSmartNative,
      smartArgs({ modelId: "m1", quantity: 3 }, { over: true, sep: true }),
    );
    expect(res.merged).toBe(false);
    await t.run(async (ctx) => {
      const lines = (await ctx.db.query("projectLineItems").withIndex("by_versionId", (q) => q.eq("versionId", "v1")).collect()).filter((l) => l.modelId === "m1");
      expect(lines).toHaveLength(2); // separate row created
    });
  });

  test("group-suggested-price is recomputed + persisted onto the group", async () => {
    const t = makeT();
    await seedProjectModel(t, { dailyRate: 10 });
    await t.run(async (ctx) => {
      await ctx.db.insert("projectGroups", { versionId: "v-p1", lineageId: "g1", id: "g1", organizationId: ORG, projectId: "p1", title: "Stage", suggestedPrice: 0, sortOrder: 0 });
    });
    await t.withIdentity(asUser(ORG)).mutation(
      api.lineItemWrites.addLineItemSmartNative,
      smartArgs({ modelId: "m1", quantity: 2, groupId: "g1" }, { over: true }),
    );
    await t.run(async (ctx) => {
      const g = await ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", "g1")).first();
      expect(g?.suggestedPrice).toBe(20); // dailyRate 10 × 1 chargeable day (no project dates) × qty 2
    });
  });

  test("availability: throws INSUFFICIENT_STOCK when qty exceeds free stock", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED", dailyRate: 10 });
      for (let i = 0; i < 3; i++) await ctx.db.insert("assets", { id: `a${i}`, organizationId: ORG, modelId: "m1", assetTag: `A-${i}`, status: "AVAILABLE", isActive: true });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "booked", id: "booked", organizationId: ORG, projectId: "p1", modelId: "m1", type: "EQUIPMENT", quantity: 3, status: "CONFIRMED", isKitChild: false });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, smartArgs({ modelId: "m1", quantity: 1 })),
    ).rejects.toThrow(/Only 0 of 1 requested are free/);
  });

  test("availability: allowOverbook bypasses enforcement", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED", dailyRate: 10 });
      for (let i = 0; i < 3; i++) await ctx.db.insert("assets", { id: `a${i}`, organizationId: ORG, modelId: "m1", assetTag: `A-${i}`, status: "AVAILABLE", isActive: true });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "booked", id: "booked", organizationId: ORG, projectId: "p1", modelId: "m1", type: "EQUIPMENT", quantity: 3, status: "CONFIRMED", isKitChild: false });
    });
    // forceSeparate so we exercise the insert path (not a merge into the booked line).
    const res = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, smartArgs({ modelId: "m1", quantity: 1 }, { over: true, sep: true }));
    expect(res.merged).toBe(false);
  });

  test("accessory expansion: model bulk accessory becomes a child line (qty × parent)", async () => {
    const t = makeT();
    await seedProjectModel(t, { dailyRate: 10 });
    await t.run(async (ctx) => {
      await ctx.db.insert("bulkAssets", { id: "ba1", organizationId: ORG, modelId: "m2", assetTag: "BA-1", isActive: true });
      await ctx.db.insert("modelBulkAccessories", { id: "mba1", organizationId: ORG, modelId: "m1", bulkAssetId: "ba1", quantity: 2, addedById: USER });
    });
    await t.withIdentity(asUser(ORG)).mutation(
      api.lineItemWrites.addLineItemSmartNative,
      smartArgs({ modelId: "m1", quantity: 3 }, { over: true, acc: true }),
    );
    await t.run(async (ctx) => {
      const children = await ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "sm1")).collect();
      expect(children).toHaveLength(1);
      expect(children[0].childKind).toBe("ACCESSORY");
      expect(children[0].bulkAssetId).toBe("ba1");
      expect(children[0].quantity).toBe(6); // 2 × parent qty 3
    });
  });

  describe("accessoryPlan (issue #794)", () => {
    async function seedModelWithAccessories(t: ReturnType<typeof makeT>) {
      await seedProjectModel(t, { dailyRate: 10 });
      await t.run(async (ctx) => {
        await ctx.db.insert("bulkAssets", { id: "ba-def", organizationId: ORG, modelId: "m1", assetTag: "BA-DEF", isActive: true });
        await ctx.db.insert("bulkAssets", { id: "ba-opt", organizationId: ORG, modelId: "m1", assetTag: "BA-OPT", isActive: true });
        await ctx.db.insert("modelBulkAccessories", { id: "mba-def", organizationId: ORG, modelId: "m1", bulkAssetId: "ba-def", quantity: 2, addedById: USER });
        await ctx.db.insert("modelBulkAccessories", { id: "mba-opt", organizationId: ORG, modelId: "m1", bulkAssetId: "ba-opt", quantity: 1, inclusion: "OPTIONAL", addedById: USER });
      });
    }
    const children = (t: ReturnType<typeof makeT>) =>
      t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "sm1")).collect());

    test("no plan: DEFAULT expands, OPTIONAL does not", async () => {
      const t = makeT();
      await seedModelWithAccessories(t);
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, smartArgs({ modelId: "m1", quantity: 2 }, { over: true, acc: true }));
      const kids = await children(t);
      expect(kids.map((c) => c.bulkAssetId)).toEqual(["ba-def"]);
      expect(kids[0].quantity).toBe(4); // 2 × parent qty 2
    });

    test("plan.excluded deselects a DEFAULT", async () => {
      const t = makeT();
      await seedModelWithAccessories(t);
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, {
        ...smartArgs({ modelId: "m1", quantity: 1 }, { over: true, acc: true }),
        accessoryPlan: { excluded: ["ba-def"], added: [] },
      });
      expect(await children(t)).toHaveLength(0);
    });

    test("plan.added opts an OPTIONAL in (default quantity, or an override)", async () => {
      const t = makeT();
      await seedModelWithAccessories(t);
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, {
        ...smartArgs({ modelId: "m1", quantity: 3 }, { over: true, acc: true }),
        accessoryPlan: { excluded: [], added: [{ bulkAssetId: "ba-opt", quantityPerParent: 5 }] },
      });
      const kids = (await children(t)).sort((a, b) => (a.bulkAssetId ?? "").localeCompare(b.bulkAssetId ?? ""));
      expect(kids.map((c) => c.bulkAssetId)).toEqual(["ba-def", "ba-opt"]);
      expect(kids.find((c) => c.bulkAssetId === "ba-opt")?.quantity).toBe(15); // override 5 × parent qty 3
    });

    test("the plan is persisted on the parent line", async () => {
      const t = makeT();
      await seedModelWithAccessories(t);
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, {
        ...smartArgs({ modelId: "m1", quantity: 1 }, { over: true, acc: true }),
        accessoryPlan: { excluded: ["ba-def"], added: [] },
      });
      const line = await t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "sm1")).unique());
      expect(line?.accessoryPlan).toEqual({ excluded: ["ba-def"], added: [] });
    });

    test("rejects an oversized accessoryPlan array (R-8.6.2)", async () => {
      const t = makeT();
      await seedModelWithAccessories(t);
      const excluded = Array.from({ length: 201 }, (_, i) => `ba-${i}`);
      await expect(
        t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, {
          ...smartArgs({ modelId: "m1", quantity: 1 }, { over: true, acc: true }),
          accessoryPlan: { excluded, added: [] },
        }),
      ).rejects.toThrow(/accessoryPlan/);
    });

    describe("excludedReasons audit trail (issue #794 follow-up)", () => {
      test("a deselected default WITH a reason writes a distinct audit log entry", async () => {
        const t = makeT();
        await seedModelWithAccessories(t);
        await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, {
          ...smartArgs({ modelId: "m1", quantity: 1 }, { over: true, acc: true }),
          accessoryPlan: { excluded: ["ba-def"], added: [], excludedReasons: [{ bulkAssetId: "ba-def", reason: "customer supplying their own" }] },
        });
        const logs = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_organizationId", (q) => q.eq("organizationId", ORG)).collect());
        const removal = logs.find((l) => /Removed default accessory/i.test(l.summary ?? ""));
        expect(removal?.summary).toMatch(/BA-DEF/);
        expect(removal?.summary).toMatch(/customer supplying their own/);
      });

      test("a deselected default with NO reason writes no extra audit entry", async () => {
        const t = makeT();
        await seedModelWithAccessories(t);
        await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, {
          ...smartArgs({ modelId: "m1", quantity: 1 }, { over: true, acc: true }),
          accessoryPlan: { excluded: ["ba-def"], added: [] },
        });
        const logs = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_organizationId", (q) => q.eq("organizationId", ORG)).collect());
        expect(logs.some((l) => /Removed default accessory/i.test(l.summary ?? ""))).toBe(false);
      });

      test("rejects an excludedReasons entry with an empty reason (R-8.6.2)", async () => {
        const t = makeT();
        await seedModelWithAccessories(t);
        await expect(
          t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, {
            ...smartArgs({ modelId: "m1", quantity: 1 }, { over: true, acc: true }),
            accessoryPlan: { excluded: ["ba-def"], added: [], excludedReasons: [{ bulkAssetId: "ba-def", reason: "" }] },
          }),
        ).rejects.toThrow(/excludedReasons/);
      });
    });
  });

  test("cross-org modelId is rejected (by_cuid is global)", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      // Model belongs to ANOTHER org.
      await ctx.db.insert("models", { id: "m1", organizationId: "org_other", name: "PAR", assetType: "SERIALIZED", dailyRate: 10 });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, smartArgs({ modelId: "m1", quantity: 1 }, { over: true })),
    ).rejects.toThrow(/not found in your organization/);
  });

  test("cross-org groupId is rejected", async () => {
    const t = makeT();
    await seedProjectModel(t, { dailyRate: 10 });
    await t.run(async (ctx) => {
      await ctx.db.insert("projectGroups", { versionId: "v-px", lineageId: "g1", id: "g1", organizationId: "org_other", projectId: "px", title: "X", suggestedPrice: 0, sortOrder: 0 });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, smartArgs({ modelId: "m1", quantity: 1, groupId: "g1" }, { over: true })),
    ).rejects.toThrow(/not found in your organization/);
  });

  test("dup-guard: a reused client id is rejected", async () => {
    const t = makeT();
    await seedProjectModel(t, { dailyRate: 10 });
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "sm1", id: "sm1", organizationId: ORG, projectId: "p1", type: "EQUIPMENT", quantity: 1, status: "CONFIRMED", isKitChild: false, description: "existing" });
    });
    // forceSeparate so we skip the merge path and reach the insert dup-guard.
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, smartArgs({ modelId: "m1", quantity: 1 }, { over: true, sep: true })),
    ).rejects.toThrow(/already exists/);
  });

  test("viewer denied", async () => {
    const t = makeT();
    await member(t, "viewer");
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, smartArgs({ modelId: "m1", quantity: 1 }, { over: true })),
    ).rejects.toThrow(/insufficient permissions/i);
  });

  // R-8.6.2 — lineItemSchema string-length bounds, mirrored server-side.
  test("rejects a description over the 500-char bound", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, smartArgs({ description: "x".repeat(501) })),
    ).rejects.toThrow(/description/);
  });
  test("rejects a subhireOrderNumber over the 100-char bound", async () => {
    const t = makeT();
    await member(t, "member");
    await seedProject(t);
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, smartArgs({ subhireOrderNumber: "x".repeat(101) })),
    ).rejects.toThrow(/subhireOrderNumber/);
  });
});

describe("lineItemWrites.updateAccessoryPlanNative", () => {
  async function seed(t: ReturnType<typeof makeT>, lineExtra: Record<string, unknown> = {}) {
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED" });
      await ctx.db.insert("bulkAssets", { id: "ba-def", organizationId: ORG, modelId: "m1", assetTag: "BA-DEF", isActive: true });
      await ctx.db.insert("bulkAssets", { id: "ba-opt", organizationId: ORG, modelId: "m1", assetTag: "BA-OPT", isActive: true });
      await ctx.db.insert("modelBulkAccessories", { id: "mba-def", organizationId: ORG, modelId: "m1", bulkAssetId: "ba-def", quantity: 2, addedById: USER });
      await ctx.db.insert("modelBulkAccessories", { id: "mba-opt", organizationId: ORG, modelId: "m1", bulkAssetId: "ba-opt", quantity: 1, inclusion: "OPTIONAL", addedById: USER });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1",
        id: "li1", organizationId: ORG, projectId: "p1", type: "EQUIPMENT", modelId: "m1", quantity: 2,
        status: "CONFIRMED", isKitChild: false, checkedOutQuantity: 0, createdAt: NOW, updatedAt: NOW, ...lineExtra,
      });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "child-def",
        id: "child-def", organizationId: ORG, projectId: "p1", type: "EQUIPMENT", parentLineItemId: "li1",
        isKitChild: true, childKind: "ACCESSORY", bulkAssetId: "ba-def", quantity: 4, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW,
      });
    });
  }
  const updateArgs = (plan: { excluded: string[]; added: { bulkAssetId: string; quantityPerParent?: number }[] }) => ({
    id: "li1", organizationId: ORG, accessoryPlan: plan, actor: ACTOR, auditId: "log1", now: NOW,
  });
  const children = (t: ReturnType<typeof makeT>) =>
    t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "li1")).collect());

  test("excluding the DEFAULT removes its existing child line", async () => {
    const t = makeT();
    await seed(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.updateAccessoryPlanNative, updateArgs({ excluded: ["ba-def"], added: [] }));
    expect(await children(t)).toHaveLength(0);
  });

  test("opting an OPTIONAL in creates a new child line, scaled by line quantity", async () => {
    const t = makeT();
    await seed(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.updateAccessoryPlanNative, updateArgs({ excluded: [], added: [{ bulkAssetId: "ba-opt" }] }));
    const kids = await children(t);
    expect(kids.map((c) => c.bulkAssetId).sort()).toEqual(["ba-def", "ba-opt"]);
    expect(kids.find((c) => c.bulkAssetId === "ba-opt")?.quantity).toBe(2); // 1 × line qty 2
  });

  // #1221 follow-up — a pre-existing bug fixed as part of this task: reconciled
  // accessory children now inherit the PARENT line's own versionId. Before the
  // fix, `accessoryChildInsertBase` stamped no versionId at all — a child was
  // invisible to every by_versionId read (live or not), not just a non-live one.
  test("a newly-reconciled accessory child inherits the parent's versionId (was unstamped before #1221)", async () => {
    const t = makeT();
    await t.run(async (ctx) => {
      await ctx.db.insert("projectVersions", { id: "v-p1-b", organizationId: ORG, projectId: "p1", number: 2, contentState: "ready", createdAt: NOW, createdById: "u1" });
    });
    await seed(t, { versionId: "v-p1-b" });
    await t.run(async (ctx) => {
      // Re-point the seeded child onto the non-live version too, so the fixture
      // is internally consistent (the parent was moved after seed() ran).
      const child = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "child-def")).unique();
      await ctx.db.patch(child!._id, { versionId: "v-p1-b" });
    });
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.updateAccessoryPlanNative, updateArgs({ excluded: [], added: [{ bulkAssetId: "ba-opt" }] }));
    const kids = await children(t);
    const newChild = kids.find((c) => c.bulkAssetId === "ba-opt");
    expect(newChild?.versionId).toBe("v-p1-b");
    expect(newChild?.lineageId).toBe(newChild?.id); // fresh lineage, same convention as every other insert
  });

  test("the plan is saved on the line", async () => {
    const t = makeT();
    await seed(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.updateAccessoryPlanNative, updateArgs({ excluded: ["ba-def"], added: [] }));
    const line = await t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).unique());
    expect(line?.accessoryPlan).toEqual({ excluded: ["ba-def"], added: [] });
  });

  test("hard-blocks once the line has deployed", async () => {
    const t = makeT();
    await seed(t, { status: "CHECKED_OUT", checkedOutQuantity: 2 });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.updateAccessoryPlanNative, updateArgs({ excluded: ["ba-def"], added: [] })),
    ).rejects.toThrow(/already deployed/i);
    // No write happened.
    expect((await children(t))[0]?.bulkAssetId).toBe("ba-def");
  });

  test("refuses to drop an accessory child that has itself already deployed", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItemUnits", {
        id: "u1", organizationId: ORG, lineItemId: "child-def", ordinal: 0, bulkAssetId: "ba-def",
        quantity: 4, returnedQuantity: 0, status: "CHECKED_OUT", createdAt: NOW, updatedAt: NOW,
      });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.updateAccessoryPlanNative, updateArgs({ excluded: ["ba-def"], added: [] })),
    ).rejects.toThrow(/already deployed/i);
  });

  describe("quantity changes rescale accessory children", () => {
    const patchArgs = (quantity: number) => ({
      id: "li1", orgId: ORG, entityName: "PAR", allowOverbook: true, actor: ACTOR, auditId: "log-q", now: NOW,
      set: { quantity, updatedAt: NOW }, clear: [] as string[],
    });
    const defChild = async (t: ReturnType<typeof makeT>) => (await children(t)).find((c) => c.bulkAssetId === "ba-def");

    test("patching the quantity DOWN shrinks the accessory (2 → 1 parent ⇒ 4 → 2)", async () => {
      const t = makeT();
      await seed(t);
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, patchArgs(1));
      expect((await defChild(t))?.quantity).toBe(2);
    });

    test("patching the quantity UP grows the accessory (2 → 5 parents ⇒ 4 → 10)", async () => {
      const t = makeT();
      await seed(t);
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, patchArgs(5));
      expect((await defChild(t))?.quantity).toBe(10);
    });

    test("a quantity change does NOT pull in catalog accessories added since (that stays an explicit resync)", async () => {
      const t = makeT();
      await seed(t);
      await t.run(async (ctx) => {
        await ctx.db.insert("bulkAssets", { id: "ba-new", organizationId: ORG, modelId: "m1", assetTag: "BA-NEW", isActive: true });
        await ctx.db.insert("modelBulkAccessories", { id: "mba-new", organizationId: ORG, modelId: "m1", bulkAssetId: "ba-new", quantity: 1, addedById: USER });
      });
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, patchArgs(1));
      expect((await children(t)).map((c) => c.bulkAssetId)).toEqual(["ba-def"]);
    });

    test("a deployed line's accessories are left alone", async () => {
      const t = makeT();
      await seed(t, { status: "CHECKED_OUT", checkedOutQuantity: 1 });
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, patchArgs(1));
      expect((await defChild(t))?.quantity).toBe(4);
    });

    test("a patch that leaves the quantity unchanged doesn't touch the accessory", async () => {
      const t = makeT();
      await seed(t);
      await t.run(async (ctx) => {
        const c = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "child-def")).unique();
        await ctx.db.patch(c!._id, { quantity: 7 }); // deliberately out of step
      });
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, { ...patchArgs(2), set: { notes: "n", updatedAt: NOW } });
      expect((await defChild(t))?.quantity).toBe(7);
    });
  });

  test("rejects a line that has no model or asset", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li2", id: "li2", organizationId: ORG, projectId: "p1", type: "EQUIPMENT", quantity: 1, status: "CONFIRMED", isKitChild: false, createdAt: NOW, updatedAt: NOW });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.updateAccessoryPlanNative, { id: "li2", organizationId: ORG, accessoryPlan: { excluded: [], added: [] }, actor: ACTOR, auditId: "log1", now: NOW }),
    ).rejects.toThrow(/no model or asset/i);
  });

  test("rejects an accessory CHILD line (only a parent can have a plan)", async () => {
    const t = makeT();
    await seed(t);
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.updateAccessoryPlanNative, { id: "child-def", organizationId: ORG, accessoryPlan: { excluded: [], added: [] }, actor: ACTOR, auditId: "log1", now: NOW }),
    ).rejects.toThrow(/Only a parent/i);
  });

  test("viewer denied", async () => {
    const t = makeT();
    await member(t, "viewer");
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.updateAccessoryPlanNative, updateArgs({ excluded: [], added: [] })),
    ).rejects.toThrow(/insufficient permissions/i);
  });
});

describe("lineItemWrites.resyncProjectAccessoriesNative", () => {
  async function seed(t: ReturnType<typeof makeT>, lineExtra: Record<string, unknown> = {}) {
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false });
      await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED" });
      await ctx.db.insert("bulkAssets", { id: "ba-def", organizationId: ORG, modelId: "m1", assetTag: "BA-DEF", isActive: true });
      await ctx.db.insert("modelBulkAccessories", { id: "mba-def", organizationId: ORG, modelId: "m1", bulkAssetId: "ba-def", quantity: 2, addedById: USER });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1",
        id: "li1", organizationId: ORG, projectId: "p1", type: "EQUIPMENT", modelId: "m1", quantity: 2,
        status: "CONFIRMED", isKitChild: false, checkedOutQuantity: 0, createdAt: NOW, updatedAt: NOW, ...lineExtra,
      });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "child-def",
        id: "child-def", organizationId: ORG, projectId: "p1", type: "EQUIPMENT", parentLineItemId: "li1",
        isKitChild: true, childKind: "ACCESSORY", bulkAssetId: "ba-def", quantity: 4, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW,
      });
    });
  }
  const resyncArgs = { projectId: "p1", organizationId: ORG, actor: ACTOR, auditId: "log1", now: NOW };
  const childrenOfLi1 = (t: ReturnType<typeof makeT>) =>
    t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "li1")).collect());

  test("no-ops when the catalog hasn't changed since the line was added", async () => {
    const t = makeT();
    await seed(t);
    const result = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectAccessoriesNative, resyncArgs);
    expect(result).toEqual({ linesChecked: 1, linesUpdated: 0, childrenAdded: 0, childrenRemoved: 0 });
    expect(await childrenOfLi1(t)).toHaveLength(1);
  });

  test("adds a new model DEFAULT accessory configured after the line was already added", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("bulkAssets", { id: "ba-new", organizationId: ORG, modelId: "m1", assetTag: "BA-NEW", isActive: true });
      await ctx.db.insert("modelBulkAccessories", { id: "mba-new", organizationId: ORG, modelId: "m1", bulkAssetId: "ba-new", quantity: 1, addedById: USER });
    });
    const result = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectAccessoriesNative, resyncArgs);
    expect(result).toEqual({ linesChecked: 1, linesUpdated: 1, childrenAdded: 1, childrenRemoved: 0 });
    const kids = await childrenOfLi1(t);
    expect(kids.map((c) => c.bulkAssetId).sort()).toEqual(["ba-def", "ba-new"]);
    expect(kids.find((c) => c.bulkAssetId === "ba-new")?.quantity).toBe(2); // 1 × line qty 2
  });

  test("skips a line that has already deployed — catalog change never reaches it", async () => {
    const t = makeT();
    await seed(t, { status: "CHECKED_OUT", checkedOutQuantity: 2 });
    await t.run(async (ctx) => {
      await ctx.db.insert("bulkAssets", { id: "ba-new", organizationId: ORG, modelId: "m1", assetTag: "BA-NEW", isActive: true });
      await ctx.db.insert("modelBulkAccessories", { id: "mba-new", organizationId: ORG, modelId: "m1", bulkAssetId: "ba-new", quantity: 1, addedById: USER });
    });
    const result = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectAccessoriesNative, resyncArgs);
    expect(result).toEqual({ linesChecked: 0, linesUpdated: 0, childrenAdded: 0, childrenRemoved: 0 });
    expect(await childrenOfLi1(t)).toHaveLength(1);
  });

  test("viewer denied", async () => {
    const t = makeT();
    await member(t, "viewer");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false });
      await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectAccessoriesNative, resyncArgs),
    ).rejects.toThrow(/insufficient permissions/i);
  });
});

describe("lineItemWrites.resyncProjectKitsNative", () => {
  async function seedKit(t: ReturnType<typeof makeT>, opts: { pricingMode: "ITEMIZED" | "KIT_PRICE"; lineExtra?: Record<string, unknown> }) {
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false });
      await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "Mic", assetType: "SERIALIZED", defaultRentalPrice: 20, dailyRate: 20 });
      await ctx.db.insert("models", { id: "m2", organizationId: ORG, name: "Cable", assetType: "BULK", defaultRentalPrice: 5, dailyRate: 5 });
      await ctx.db.insert("assets", { id: "a-def", organizationId: ORG, modelId: "m1", assetTag: "A-DEF", status: "AVAILABLE" });
      await ctx.db.insert("bulkAssets", { id: "ba-def", organizationId: ORG, modelId: "m2", assetTag: "BA-DEF", isActive: true });
      await ctx.db.insert("kits", { id: "kit1", organizationId: ORG, assetTag: "KIT-1", name: "Rack" });
      await ctx.db.insert("kitSerializedItems", { id: "ks-def", organizationId: ORG, kitId: "kit1", assetId: "a-def", addedById: USER });
      await ctx.db.insert("kitBulkItems", { id: "kb-def", organizationId: ORG, kitId: "kit1", bulkAssetId: "ba-def", quantity: 2, addedById: USER });
      const itemized = opts.pricingMode === "ITEMIZED";
      await ctx.db.insert("projectLineItems", {
        versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", type: "EQUIPMENT",
        kitId: "kit1", isKitChild: false, pricingMode: opts.pricingMode, quantity: 1, status: "CONFIRMED",
        checkedOutQuantity: 0, createdAt: NOW, updatedAt: NOW, ...opts.lineExtra,
      });
      await ctx.db.insert("projectLineItems", {
        versionId: "v-p1", lineageId: "child-a-def", id: "child-a-def", organizationId: ORG, projectId: "p1", type: "EQUIPMENT",
        parentLineItemId: "li1", isKitChild: true, modelId: "m1", assetId: "a-def", quantity: 1,
        unitPrice: itemized ? 20 : undefined, lineTotal: itemized ? 20 : undefined, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW,
      });
      await ctx.db.insert("projectLineItems", {
        versionId: "v-p1", lineageId: "child-ba-def", id: "child-ba-def", organizationId: ORG, projectId: "p1", type: "EQUIPMENT",
        parentLineItemId: "li1", isKitChild: true, modelId: "m2", bulkAssetId: "ba-def", quantity: 2,
        unitPrice: itemized ? 5 : undefined, lineTotal: itemized ? 10 : undefined, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW,
      });
    });
  }
  const resyncArgs = { projectId: "p1", organizationId: ORG, actor: ACTOR, auditId: "log1", now: NOW };
  const childrenOfLi1 = (t: ReturnType<typeof makeT>) =>
    t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "li1")).collect());

  test("BK-E: `lineItemId` syncs ONE kit line; a line that is not a kit line on the job is refused", async () => {
    const t = makeT();
    await seedKit(t, { pricingMode: "ITEMIZED" });
    await t.run(async (ctx) => {
      await ctx.db.insert("models", { id: "m3", organizationId: ORG, name: "Stand", assetType: "SERIALIZED", defaultRentalPrice: 8 });
      await ctx.db.insert("assets", { id: "a-new", organizationId: ORG, modelId: "m3", assetTag: "A-NEW", status: "AVAILABLE" });
      await ctx.db.insert("kitSerializedItems", { id: "ks-new", organizationId: ORG, kitId: "kit1", assetId: "a-new", addedById: USER });
      // A second kit line on the same kit that must be left alone.
      await ctx.db.insert("projectLineItems", {
        versionId: "v-p1", lineageId: "li2", id: "li2", organizationId: ORG, projectId: "p1", type: "EQUIPMENT",
        kitId: "kit1", isKitChild: false, pricingMode: "ITEMIZED", quantity: 1, status: "CONFIRMED", checkedOutQuantity: 0, createdAt: NOW, updatedAt: NOW,
      });
    });
    const one = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectKitsNative, { ...resyncArgs, lineItemId: "li1" });
    expect(one.linesChecked).toBe(1);
    expect(one.childrenAdded).toBe(1);
    const li2Kids = await t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "li2")).collect());
    expect(li2Kids).toHaveLength(0);
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectKitsNative, { ...resyncArgs, auditId: "log2", lineItemId: "child-a-def" }),
    ).rejects.toThrow(/kit line was not found/);
  });

  test("no-ops when the kit's membership hasn't changed since the line was added", async () => {
    const t = makeT();
    await seedKit(t, { pricingMode: "ITEMIZED" });
    const result = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectKitsNative, resyncArgs);
    expect(result).toEqual({ linesChecked: 1, linesUpdated: 0, childrenAdded: 0, childrenRemoved: 0, unpricedChildrenAdded: 0 });
    expect(await childrenOfLi1(t)).toHaveLength(2);
  });

  test("ITEMIZED — adds a new member configured on the kit after the line was already added, priced from the model rate", async () => {
    const t = makeT();
    await seedKit(t, { pricingMode: "ITEMIZED" });
    await t.run(async (ctx) => {
      await ctx.db.insert("models", { id: "m3", organizationId: ORG, name: "Stand", assetType: "SERIALIZED", defaultRentalPrice: 8, dailyRate: 8 });
      await ctx.db.insert("assets", { id: "a-new", organizationId: ORG, modelId: "m3", assetTag: "A-NEW", status: "AVAILABLE" });
      await ctx.db.insert("kitSerializedItems", { id: "ks-new", organizationId: ORG, kitId: "kit1", assetId: "a-new", addedById: USER });
    });
    const result = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectKitsNative, resyncArgs);
    expect(result).toEqual({ linesChecked: 1, linesUpdated: 1, childrenAdded: 1, childrenRemoved: 0, unpricedChildrenAdded: 0 });
    const kids = await childrenOfLi1(t);
    expect(kids).toHaveLength(3);
    const added = kids.find((c) => c.assetId === "a-new");
    expect(added?.unitPrice).toBe(8);
    expect(added?.lineTotal).toBe(8);
  });

  test("KIT_PRICE — a newly-added member lands unpriced (the bundle price doesn't change)", async () => {
    const t = makeT();
    await seedKit(t, { pricingMode: "KIT_PRICE", lineExtra: { unitPrice: 100, lineTotal: 100 } });
    await t.run(async (ctx) => {
      await ctx.db.insert("models", { id: "m3", organizationId: ORG, name: "Stand", assetType: "SERIALIZED", defaultRentalPrice: 8, dailyRate: 8 });
      await ctx.db.insert("assets", { id: "a-new", organizationId: ORG, modelId: "m3", assetTag: "A-NEW", status: "AVAILABLE" });
      await ctx.db.insert("kitSerializedItems", { id: "ks-new", organizationId: ORG, kitId: "kit1", assetId: "a-new", addedById: USER });
    });
    const result = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectKitsNative, resyncArgs);
    expect(result).toEqual({ linesChecked: 1, linesUpdated: 1, childrenAdded: 1, childrenRemoved: 0, unpricedChildrenAdded: 1 });
    const added = (await childrenOfLi1(t)).find((c) => c.assetId === "a-new");
    expect(added?.unitPrice).toBeUndefined();
    expect(added?.lineTotal).toBeUndefined();
    // Parent's own bundle price is untouched — resync never reprices it.
    const parent = await t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first());
    expect(parent?.unitPrice).toBe(100);
  });

  test("removes a child whose member was taken off the kit", async () => {
    const t = makeT();
    await seedKit(t, { pricingMode: "ITEMIZED" });
    await t.run(async (ctx) => {
      const ks = await ctx.db.query("kitSerializedItems").withIndex("by_cuid", (q) => q.eq("id", "ks-def")).unique();
      if (ks) await ctx.db.delete(ks._id);
    });
    const result = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectKitsNative, resyncArgs);
    expect(result).toEqual({ linesChecked: 1, linesUpdated: 1, childrenAdded: 0, childrenRemoved: 1, unpricedChildrenAdded: 0 });
    const kids = await childrenOfLi1(t);
    expect(kids.map((c) => c.assetId).filter(Boolean)).toEqual([]);
  });

  test("rescales a kept bulk member's quantity (and ITEMIZED price) when the kit's own quantity changed", async () => {
    const t = makeT();
    await seedKit(t, { pricingMode: "ITEMIZED" });
    await t.run(async (ctx) => {
      const kb = await ctx.db.query("kitBulkItems").withIndex("by_cuid", (q) => q.eq("id", "kb-def")).unique();
      if (kb) await ctx.db.patch(kb._id, { quantity: 5 });
    });
    const result = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectKitsNative, resyncArgs);
    expect(result.linesUpdated).toBe(0); // rescale isn't an add/remove — still counted as "checked"
    const child = (await childrenOfLi1(t)).find((c) => c.bulkAssetId === "ba-def");
    expect(child?.quantity).toBe(5);
    expect(child?.unitPrice).toBe(5);
    expect(child?.lineTotal).toBe(25);
  });

  test("skips a kit line whose parent has already deployed", async () => {
    const t = makeT();
    await seedKit(t, { pricingMode: "ITEMIZED", lineExtra: { status: "CHECKED_OUT", checkedOutQuantity: 1 } });
    await t.run(async (ctx) => {
      const ks = await ctx.db.query("kitSerializedItems").withIndex("by_cuid", (q) => q.eq("id", "ks-def")).unique();
      if (ks) await ctx.db.delete(ks._id);
    });
    const result = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectKitsNative, resyncArgs);
    expect(result).toEqual({ linesChecked: 0, linesUpdated: 0, childrenAdded: 0, childrenRemoved: 0, unpricedChildrenAdded: 0 });
    expect(await childrenOfLi1(t)).toHaveLength(2);
  });

  test("skips a kit line whose member child has already deployed, even though the parent hasn't", async () => {
    const t = makeT();
    await seedKit(t, { pricingMode: "ITEMIZED" });
    await t.run(async (ctx) => {
      const child = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "child-a-def")).unique();
      if (child) await ctx.db.patch(child._id, { status: "CHECKED_OUT", checkedOutQuantity: 1 });
      const ks = await ctx.db.query("kitSerializedItems").withIndex("by_cuid", (q) => q.eq("id", "ks-def")).unique();
      if (ks) await ctx.db.delete(ks._id);
    });
    const result = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectKitsNative, resyncArgs);
    expect(result).toEqual({ linesChecked: 0, linesUpdated: 0, childrenAdded: 0, childrenRemoved: 0, unpricedChildrenAdded: 0 });
    expect(await childrenOfLi1(t)).toHaveLength(2);
  });

  test("viewer denied", async () => {
    const t = makeT();
    await member(t, "viewer");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false });
      await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.resyncProjectKitsNative, resyncArgs),
    ).rejects.toThrow(/insufficient permissions/i);
  });
});

describe("lineItemWrites.recalcNative", () => {
  test("member recomputes + persists project totals (one round-trip)", async () => {
    const t = makeT();
    await member(t, "member");
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false, taxRate: 10, discountPercent: 0, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "l1", id: "l1", organizationId: ORG, projectId: "p1", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false, isOptional: false, lineTotal: 100 });
    });
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.recalcNative, { projectId: "p1", orgId: ORG, now: NOW + 5 });
    const p = await t.run(async (ctx) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first());
    expect(p?.subtotal).toBe(100);
    expect(p?.taxAmount).toBe(10); // 10% of 100
    expect(p?.total).toBe(110);
    expect(p?.updatedAt).toBe(NOW + 5);
  });

  test("viewer denied", async () => {
    const t = makeT();
    await member(t, "viewer");
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.recalcNative, { projectId: "p1", orgId: ORG, now: NOW })).rejects.toThrow(/insufficient permissions/i);
  });
});

// ─── Category price rollup, per-item reveal ──────────────────────────────────
//
// `revealPriceInRollup` is display-only (src/lib/category-pricing-display.ts),
// but it arrives through patchNative's `v.any()` `set`, so the boundary rules
// matter: strict boolean, `false` stored as an ABSENT field, and no money moved.
describe("lineItemWrites.patchNative — revealPriceInRollup", () => {
  const pargs = { id: "li1", orgId: ORG, entityName: "Light", allowOverbook: false, actor: ACTOR, auditId: "log1", now: NOW };

  async function seedPricedLine(t: ReturnType<typeof makeT>, reveal?: boolean) {
    await member(t, "member");
    await seedProject(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", { versionId: "v-p1", lineageId: "li1",
        id: "li1", organizationId: ORG, projectId: "p1", description: "Light",
        quantity: 2, unitPrice: 50, duration: 3, lineTotal: 300,
        status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false,
        ...(reveal === undefined ? {} : { revealPriceInRollup: reveal }),
      });
    });
  }

  const readLine = (t: ReturnType<typeof makeT>) =>
    t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).first());

  test("sets the flag without moving any money", async () => {
    const t = makeT();
    await seedPricedLine(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
      ...pargs, set: { revealPriceInRollup: true, updatedAt: NOW }, clear: [], emitSideEffects: true,
    });
    const li = await readLine(t);
    expect(li?.revealPriceInRollup).toBe(true);
    // The toggle recomputes lineTotal from the line's OWN unchanged inputs, so
    // it lands back on the same number rather than clearing it.
    expect(li?.lineTotal).toBe(300);
    expect(li?.unitPrice).toBe(50);
    expect(li?.quantity).toBe(2);
  });

  test("clearing the flag removes the field entirely", async () => {
    const t = makeT();
    await seedPricedLine(t, true);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
      ...pargs, set: { updatedAt: NOW }, clear: ["revealPriceInRollup"], emitSideEffects: true,
    });
    expect((await readLine(t))?.revealPriceInRollup).toBeUndefined();
    expect((await readLine(t))?.lineTotal).toBe(300);
  });

  // "hidden" must have exactly ONE representation, or a later read has to decide
  // whether `false` and absent mean the same thing.
  test("an explicit false is normalised to an absent field", async () => {
    const t = makeT();
    await seedPricedLine(t, true);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
      ...pargs, set: { revealPriceInRollup: false, updatedAt: NOW }, clear: [], emitSideEffects: true,
    });
    expect((await readLine(t))?.revealPriceInRollup).toBeUndefined();
  });

  test("a truthy non-boolean does not reveal the price (fails closed)", async () => {
    const t = makeT();
    await seedPricedLine(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
      ...pargs, set: { revealPriceInRollup: "yes", updatedAt: NOW }, clear: [], emitSideEffects: true,
    });
    expect((await readLine(t))?.revealPriceInRollup).toBeUndefined();
  });

  // The second client-document disclosure flag (src/lib/group-child-disclosure.ts)
  // goes through the same normalisation loop, so it gets the same guarantees.
  test("showInGroupOnDocs follows the identical boundary rules", async () => {
    const t = makeT();
    await seedPricedLine(t);
    const set = (value: unknown) =>
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
        ...pargs, set: { showInGroupOnDocs: value, updatedAt: NOW }, clear: [], emitSideEffects: true,
      });

    await set(true);
    expect((await readLine(t))?.showInGroupOnDocs).toBe(true);
    expect((await readLine(t))?.lineTotal).toBe(300);

    await set(false);
    expect((await readLine(t))?.showInGroupOnDocs).toBeUndefined();

    await set("yes");
    expect((await readLine(t))?.showInGroupOnDocs).toBeUndefined();
  });

  test("the two disclosure flags are independent", async () => {
    const t = makeT();
    await seedPricedLine(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
      ...pargs, set: { revealPriceInRollup: true, updatedAt: NOW }, clear: [], emitSideEffects: true,
    });
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
      ...pargs, set: { showInGroupOnDocs: true, updatedAt: NOW }, clear: [], emitSideEffects: true,
    });
    const li = await readLine(t);
    expect(li?.revealPriceInRollup).toBe(true);
    expect(li?.showInGroupOnDocs).toBe(true);
  });

  // #1249 — the revenue-allocation opt-out joins the same normalisation loop, so
  // it inherits the same boundary guarantees. It is NOT a client-document flag:
  // it changes internal attribution only, which is why it is absent from
  // LOCKED_LINE_ITEM_FIELDS and never touches the line's money.
  describe("excludeFromRoi (#1249)", () => {
    test("follows the identical boundary rules and moves no money", async () => {
      const t = makeT();
      await seedPricedLine(t);
      const set = (value: unknown) =>
        t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
          ...pargs, set: { excludeFromRoi: value, updatedAt: NOW }, clear: [], emitSideEffects: true,
        });

      await set(true);
      expect((await readLine(t))?.excludeFromRoi).toBe(true);
      expect((await readLine(t))?.lineTotal).toBe(300);
      expect((await readLine(t))?.unitPrice).toBe(50);

      // "included" has exactly ONE representation — an absent field.
      await set(false);
      expect((await readLine(t))?.excludeFromRoi).toBeUndefined();

      // A truthy non-boolean from a browser-direct caller fails closed.
      await set("yes");
      expect((await readLine(t))?.excludeFromRoi).toBeUndefined();
    });

    test("clear: [\"excludeFromRoi\"] is the include-again path", async () => {
      const t = makeT();
      await seedPricedLine(t);
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
        ...pargs, set: { excludeFromRoi: true, updatedAt: NOW }, clear: [], emitSideEffects: true,
      });
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
        ...pargs, set: { updatedAt: NOW }, clear: ["excludeFromRoi"], emitSideEffects: true,
      });
      expect((await readLine(t))?.excludeFromRoi).toBeUndefined();
    });

    test("is independent of the two client-document flags", async () => {
      const t = makeT();
      await seedPricedLine(t);
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.patchNative, {
        ...pargs, set: { excludeFromRoi: true, showInGroupOnDocs: true, updatedAt: NOW }, clear: [], emitSideEffects: true,
      });
      const li = await readLine(t);
      expect(li?.excludeFromRoi).toBe(true);
      expect(li?.showInGroupOnDocs).toBe(true);
      expect(li?.revealPriceInRollup).toBeUndefined();
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #1221 follow-up (closes Phase 5's Equipment write-side gap, FEATUREDOCS/78):
// addCustomNative / addNative / addKitNative / addLineItemSmartNative now take
// an optional `versionId`, defaulting to live, validated against the project
// (same org + project) before being trusted.
// ─────────────────────────────────────────────────────────────────────────────
describe("lineItemWrites — #1221 versionId follow-up", () => {
  /** A project with a LIVE version (v-p1) and a second, non-live version
   *  (v-p1-b) — mirrors what `versions.createNative` produces. */
  async function seedTwoVersions(t: ReturnType<typeof makeT>, orgId = ORG, projectId = "p1", opts: { pricingLocked?: boolean } = {}) {
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", {
        liveVersionId: `v-${projectId}`, id: projectId, organizationId: orgId, projectNumber: projectId.toUpperCase(),
        name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW,
        ...(opts.pricingLocked ? { pricingLocked: true, pricingLockedAt: NOW, pricingLockedById: USER } : {}),
      });
      await ctx.db.insert("projectVersions", { id: `v-${projectId}`, organizationId: orgId, projectId, number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectVersions", { id: `v-${projectId}-b`, organizationId: orgId, projectId, number: 2, contentState: "ready", createdAt: NOW, createdById: "u1" });
    });
  }

  describe("addCustomNative", () => {
    const cargs = { id: "cust1", organizationId: ORG, projectId: "p1", fields: { description: "Rigging labour", quantity: 1, unitPrice: 200 }, actor: ACTOR, auditId: "log1", now: NOW };

    test("defaults to the live version when versionId is absent", async () => {
      const t = makeT();
      await member(t, "member");
      await seedTwoVersions(t);
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, cargs);
      const li = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "cust1")).first());
      expect(li?.versionId).toBe("v-p1");
    });

    test("targets the named non-live version when versionId is supplied", async () => {
      const t = makeT();
      await member(t, "member");
      await seedTwoVersions(t);
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, { ...cargs, versionId: "v-p1-b" });
      const li = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "cust1")).first());
      expect(li?.versionId).toBe("v-p1-b");
      // sortOrder computed among the TARGET version's own siblings, not live's.
      expect(li?.sortOrder).toBe(0);
    });

    test("rejects a versionId belonging to another org (cross-tenant)", async () => {
      const t = makeT();
      await member(t, "member");
      await seedTwoVersions(t);
      await t.run(async (ctx) => {
        await ctx.db.insert("projects", { liveVersionId: "v-foreign", id: "pForeign", organizationId: "org_2", projectNumber: "F1", name: "Foreign", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
        await ctx.db.insert("projectVersions", { id: "v-foreign", organizationId: "org_2", projectId: "pForeign", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      });
      await expect(
        t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, { ...cargs, versionId: "v-foreign" }),
      ).rejects.toThrow();
      const li = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "cust1")).first());
      expect(li).toBeNull();
    });

    test("rejects a versionId belonging to a different project in the SAME org (cross-project)", async () => {
      const t = makeT();
      await member(t, "member");
      await seedTwoVersions(t);
      await seedTwoVersions(t, ORG, "p2");
      await expect(
        t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, { ...cargs, versionId: "v-p2" }),
      ).rejects.toThrow();
    });

    test("lock interaction: live + locked defaults to $0; non-live + locked keeps the real price", async () => {
      const t = makeT();
      await member(t, "member");
      await seedTwoVersions(t, ORG, "p1", { pricingLocked: true });

      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, { ...cargs, id: "cust-live" });
      const live = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "cust-live")).first());
      expect(live?.unitPrice).toBe(0);
      expect(live?.pricedUnderLock).toBe(true);

      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addCustomNative, { ...cargs, id: "cust-nonlive", versionId: "v-p1-b" });
      const nonLive = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "cust-nonlive")).first());
      expect(nonLive?.unitPrice).toBe(200);
      expect(nonLive?.pricedUnderLock).toBeUndefined();
    });
  });

  describe("addNative", () => {
    const aargs = { id: "new1", organizationId: ORG, projectId: "p1", fields: { type: "EQUIPMENT" as const, description: "PAR Can", quantity: 2, unitPrice: 15 }, includeAccessories: false, allowOverbook: false, actor: ACTOR, auditId: "log1", now: NOW };

    test("targets the named non-live version, sortOrder scoped to it", async () => {
      const t = makeT();
      await member(t, "member");
      await seedTwoVersions(t);
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, { ...aargs, versionId: "v-p1-b" });
      const li = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "new1")).first());
      expect(li?.versionId).toBe("v-p1-b");
    });

    test("lock interaction: non-live target is never gated even while live is locked", async () => {
      const t = makeT();
      await member(t, "member");
      await seedTwoVersions(t, ORG, "p1", { pricingLocked: true });
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, { ...aargs, versionId: "v-p1-b" });
      const li = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "new1")).first());
      expect(li?.unitPrice).toBe(15);
      expect(li?.pricedUnderLock).toBeUndefined();
    });

    // #1221 follow-up — expandAccessoryChildLines (the at-add-time expansion)
    // now also stamps versionId on every accessory child it creates (the same
    // pre-existing gap fixed for updateAccessoryPlanNative above); this is the
    // FIRST test to exercise addNative's includeAccessories:true path at all.
    test("an accessory child created via includeAccessories lands on the SAME non-live version as its parent", async () => {
      const t = makeT();
      await member(t, "member");
      await seedTwoVersions(t);
      await t.run(async (ctx) => {
        await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED" });
        await ctx.db.insert("bulkAssets", { id: "ba-def", organizationId: ORG, modelId: "m1", assetTag: "BA-DEF", isActive: true });
        await ctx.db.insert("modelBulkAccessories", { id: "mba-def", organizationId: ORG, modelId: "m1", bulkAssetId: "ba-def", quantity: 2, addedById: USER });
      });
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addNative, {
        ...aargs, fields: { ...aargs.fields, modelId: "m1" }, includeAccessories: true, allowOverbook: true, versionId: "v-p1-b",
      });
      const parent = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "new1")).first());
      expect(parent?.versionId).toBe("v-p1-b");
      const kids = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "new1")).collect());
      expect(kids).toHaveLength(1);
      expect(kids[0].versionId).toBe("v-p1-b");
      expect(kids[0].lineageId).toBe(kids[0].id);
    });
  });

  describe("addKitNative", () => {
    const kargs = { id: "kl1", organizationId: ORG, projectId: "p1", kitId: "k1", pricingMode: "KIT_PRICE" as const, unitPrice: 500, kitLabel: "KIT-1 - Lighting", emitActivity: true, actor: ACTOR, auditId: "log1", now: NOW };

    test("parent + member children all land on the named non-live version", async () => {
      const t = makeT();
      await member(t, "member");
      await seedTwoVersions(t);
      await t.run(async (ctx) => {
        await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Lighting", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
        await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "A-1", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
        await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", createdAt: NOW, updatedAt: NOW });
        await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", addedById: USER });
      });
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addKitNative, { ...kargs, versionId: "v-p1-b" });
      const parent = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "kl1")).first());
      expect(parent?.versionId).toBe("v-p1-b");
      const children = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "kl1")).collect());
      expect(children).toHaveLength(1);
      expect(children[0].versionId).toBe("v-p1-b");
    });
  });

  describe("addLineItemSmartNative", () => {
    const sargs = {
      id: "sm1", organizationId: ORG, projectId: "p1",
      fields: { type: "EQUIPMENT" as const, modelId: "m1", description: "PAR", quantity: 2 },
      allowOverbook: true, forceSeparate: false, includeAccessories: false,
      actor: ACTOR, auditId: "log1", now: NOW,
    };

    test("targets the named non-live version", async () => {
      const t = makeT();
      await member(t, "member");
      await seedTwoVersions(t);
      await t.run(async (ctx) => { await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", createdAt: NOW, updatedAt: NOW }); });
      await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, { ...sargs, versionId: "v-p1-b" });
      const li = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "sm1")).first());
      expect(li?.versionId).toBe("v-p1-b");
    });

    test("merge-dedup only merges into a matching line on the SAME target version, not live's", async () => {
      const t = makeT();
      await member(t, "member");
      await seedTwoVersions(t);
      await t.run(async (ctx) => {
        await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", createdAt: NOW, updatedAt: NOW });
        // An existing matching line on LIVE — must NOT be merged into when the
        // add targets the non-live version.
        await ctx.db.insert("projectLineItems", {
          id: "liveLine", organizationId: ORG, projectId: "p1", versionId: "v-p1", lineageId: "liveLine",
          type: "EQUIPMENT", modelId: "m1", status: "CONFIRMED", isKitChild: false, quantity: 1,
        });
      });
      const res = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.addLineItemSmartNative, { ...sargs, versionId: "v-p1-b" });
      expect(res.merged).toBe(false);
      const liveLine = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "liveLine")).first());
      expect(liveLine?.quantity).toBe(1); // untouched
    });
  });
});
