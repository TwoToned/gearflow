// @vitest-environment node
// UX Phase 8 (§7b, D21) — seal/unseal, the seal guard on plan writes, the
// exact bulk-plan Undo, and the plan write's packed/other-job skip rules.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1";
const OTHER = "org_other";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = (orgId: string) => ({ subject: USER, orgId });
const ACTOR = { userId: USER, userName: "Alice" };
const V1 = "v-p1";

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}

const lineById = (t: T, id: string) =>
  t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).unique());
const containerById = (t: T, id: string) =>
  t.run(async (ctx) => ctx.db.query("projectContainers").withIndex("by_cuid", (q) => q.eq("id", id)).unique());

/** One project, three CUSTOM cases (c1..c3) and plannable lines li1..li3. */
async function seed(t: T, orgId = ORG) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: `m-${orgId}`, organizationId: orgId, userId: USER, role: "member" });
    await ctx.db.insert("projects", {
      id: "p1", organizationId: orgId, projectNumber: "P-1", name: "Test",
      total: 0, liveVersionId: V1, createdAt: NOW, updatedAt: NOW,
    });
    await ctx.db.insert("projectVersions", { id: V1, organizationId: orgId, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: USER });
    for (const id of ["li1", "li2", "li3"]) {
      await ctx.db.insert("projectLineItems", {
        id, organizationId: orgId, projectId: "p1", versionId: V1, lineageId: id,
        type: "EQUIPMENT", quantity: 1, sortOrder: 5, createdAt: NOW, updatedAt: NOW,
      });
    }
  });
  for (const [i, id] of ["c1", "c2", "c3"].entries()) {
    await t.withIdentity(asUser(orgId)).mutation(api.projectContainersWrites.createNative, {
      id, orgId, projectId: "p1", kind: "CUSTOM", label: `Case ${i + 1}`, now: NOW, actor: ACTOR, auditId: `a-${id}`,
    });
  }
}

const plan = (t: T, lineItemIds: string[], containerId: string | null, auditId: string, orgId = ORG) =>
  t.withIdentity(asUser(orgId)).mutation(api.projectContainersWrites.setPlannedContainerNative, {
    orgId, lineItemIds, containerId, now: NOW, actor: ACTOR, auditId,
  });
const seal = (t: T, id: string, auditId: string, orgId = ORG) =>
  t.withIdentity(asUser(orgId)).mutation(api.projectContainerPlanWrites.sealNative, { id, orgId, now: NOW, actor: ACTOR, auditId });
const unseal = (t: T, id: string, auditId: string, orgId = ORG) =>
  t.withIdentity(asUser(orgId)).mutation(api.projectContainerPlanWrites.unsealNative, { id, orgId, now: NOW, actor: ACTOR, auditId });

describe("seal / unseal", () => {
  test("seal sets sealedAt, is idempotent, and unseal clears it with its own audit row", async () => {
    const t = makeT();
    await seed(t);
    expect(await seal(t, "c1", "s1")).toEqual({ ok: true, changed: true });
    expect((await containerById(t, "c1"))?.sealedAt).toBe(NOW);
    expect(await seal(t, "c1", "s2")).toEqual({ ok: true, changed: false });
    expect(await unseal(t, "c1", "u1")).toEqual({ ok: true, changed: true });
    expect((await containerById(t, "c1"))?.sealedAt).toBeUndefined();
    expect(await unseal(t, "c1", "u2")).toEqual({ ok: true, changed: false });
    const log = (id: string) => t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", id)).first());
    expect(await log("s1")).toMatchObject({ summary: 'Sealed case "Case 1"' });
    expect(await log("u1")).toMatchObject({ summary: 'Unsealed case "Case 1"' });
    expect(await log("s2")).toBeNull(); // idempotent no-op writes nothing
  });

  test("a foreign org cannot seal or unseal (NOT_FOUND)", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m-other", organizationId: OTHER, userId: USER, role: "member" });
    });
    await expect(seal(t, "c1", "x1", OTHER)).rejects.toThrow(/not found/i);
    await expect(unseal(t, "c1", "x2", OTHER)).rejects.toThrow(/not found/i);
    expect((await containerById(t, "c1"))?.sealedAt).toBeUndefined();
  });
});

describe("seal guard on plan writes", () => {
  test("rejects planning a line INTO a sealed case; allowed again after unseal", async () => {
    const t = makeT();
    await seed(t);
    await seal(t, "c1", "s1");
    await expect(plan(t, ["li1"], "c1", "p1")).rejects.toThrow(/sealed/i);
    expect((await lineById(t, "li1"))?.plannedContainerId).toBeUndefined();
    await unseal(t, "c1", "u1");
    await expect(plan(t, ["li1"], "c1", "p2")).resolves.toMatchObject({ updated: 1 });
  });

  test("rejects planning a line OUT of a sealed case, to another case or to Unplanned, atomically", async () => {
    const t = makeT();
    await seed(t);
    await plan(t, ["li1"], "c1", "p1");
    await plan(t, ["li2"], "c2", "p2");
    await seal(t, "c1", "s1");
    await expect(plan(t, ["li1"], "c2", "p3")).rejects.toThrow(/sealed/i);
    await expect(plan(t, ["li1"], null, "p4")).rejects.toThrow(/sealed/i);
    // A batch containing one sealed-source line applies NOTHING (li2 stays put).
    await expect(plan(t, ["li2", "li1"], "c3", "p5")).rejects.toThrow(/sealed/i);
    expect((await lineById(t, "li1"))?.plannedContainerId).toBe("c1");
    expect((await lineById(t, "li2"))?.plannedContainerId).toBe("c2");
  });

  test("a line moves freely between open cases", async () => {
    const t = makeT();
    await seed(t);
    await plan(t, ["li1"], "c1", "p1");
    const r = await plan(t, ["li1"], "c2", "p2");
    expect(r.changes).toEqual([{ lineItemId: "li1", from: "c1" }]);
  });
});

const update = (t: T, id: string, patch: Record<string, unknown>, auditId: string) =>
  t.withIdentity(asUser(ORG)).mutation(api.projectContainersWrites.updateNative, {
    id, orgId: ORG, now: NOW, actor: ACTOR, auditId, ...patch,
  } as never);
const remove = (t: T, id: string, auditId: string) =>
  t.withIdentity(asUser(ORG)).mutation(api.projectContainersWrites.deleteNative, { id, orgId: ORG, now: NOW, actor: ACTOR, auditId });

describe("seal guard on case structure writes (Q3)", () => {
  test("rename of a sealed case is rejected; allowed after unseal", async () => {
    const t = makeT();
    await seed(t);
    await seal(t, "c1", "s1");
    await expect(update(t, "c1", { label: "Renamed" }, "r1")).rejects.toThrow(/sealed/i);
    expect((await containerById(t, "c1"))?.label).toBe("Case 1");
    await unseal(t, "c1", "u1");
    await expect(update(t, "c1", { label: "Renamed" }, "r2")).resolves.toEqual({ ok: true });
  });

  test("re-nesting a sealed case (into a parent, or out to the top level) is rejected", async () => {
    const t = makeT();
    await seed(t);
    await seal(t, "c1", "s1");
    await expect(update(t, "c1", { parentContainerId: "c2" }, "n1")).rejects.toThrow(/sealed/i);
    expect((await containerById(t, "c1"))?.parentContainerId).toBeUndefined();
    await unseal(t, "c1", "u1");
    await update(t, "c1", { parentContainerId: "c2" }, "n2");
    await seal(t, "c1", "s2");
    await expect(update(t, "c1", { parentContainerId: null }, "n3")).rejects.toThrow(/sealed/i);
    expect((await containerById(t, "c1"))?.parentContainerId).toBe("c2");
  });

  test("a description-only edit and an unchanged label still go through on a sealed case", async () => {
    const t = makeT();
    await seed(t);
    await seal(t, "c1", "s1");
    await expect(update(t, "c1", { description: "Fragile" }, "d1")).resolves.toEqual({ ok: true });
    await expect(update(t, "c1", { label: "Case 1" }, "d2")).resolves.toEqual({ ok: true });
  });

  test("deleting a sealed case is rejected; allowed after unseal", async () => {
    const t = makeT();
    await seed(t);
    await seal(t, "c1", "s1");
    await expect(remove(t, "c1", "x1")).rejects.toThrow(/sealed/i);
    expect(await containerById(t, "c1")).not.toBeNull();
    await unseal(t, "c1", "u1");
    await expect(remove(t, "c1", "x2")).resolves.toEqual({ ok: true });
    expect(await containerById(t, "c1")).toBeNull();
  });
});

describe("delete case returns planned lines to Unplanned, and is exactly undoable", () => {
  test("planned lines are cleared (not left dangling) with per-line audit rows", async () => {
    const t = makeT();
    await seed(t);
    await plan(t, ["li1", "li2"], "c1", "p1");
    await plan(t, ["li3"], "c2", "p2");
    await remove(t, "c1", "x1");
    expect((await lineById(t, "li1"))?.plannedContainerId).toBeUndefined();
    expect((await lineById(t, "li2"))?.plannedContainerId).toBeUndefined();
    expect((await lineById(t, "li3"))?.plannedContainerId).toBe("c2"); // another case: untouched
    const row = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "x1:li1")).first());
    expect(row?.metadata).toMatchObject({ kind: "PLAN_LINE", from: "c1", to: null });
  });

  const undoDelete = (t: T, batchAuditId: string, auditId: string, orgId = ORG) =>
    t.withIdentity(asUser(orgId)).mutation(api.projectContainerPlanWrites.undoDeleteContainerNative, {
      orgId, batchAuditId, now: NOW, actor: ACTOR, auditId,
    });

  test("Undo is ONE mutation: re-creates the case in place (same id, label, sort position) and restores its lines", async () => {
    const t = makeT();
    await seed(t);
    const before = await containerById(t, "c1");
    await plan(t, ["li1", "li2"], "c1", "p1");
    await remove(t, "c1", "x1");
    expect(await undoDelete(t, "x1", "r1")).toEqual({ id: "c1", restored: 2, skipped: 0, recreated: true, parentSealed: false });
    const back = await containerById(t, "c1");
    expect(back).toMatchObject({ label: "Case 1", sortOrder: before?.sortOrder, versionId: V1 });
    expect((await lineById(t, "li1"))?.plannedContainerId).toBe("c1");
    expect((await lineById(t, "li2"))?.plannedContainerId).toBe("c1");
    await expect(undoDelete(t, "x1", "r2")).rejects.toThrow(/already undone|already back/i);
  });

  test("Undo puts the case's Internal mark back as it was: on when it was on, off when someone turned it off", async () => {
    const t = makeT();
    await seed(t);
    const caseLine = async (id: string) => (await lineById(t, (await containerById(t, id))!.lineItemId))!;
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemInternalWrites.setInternalNative, {
      orgId: ORG, projectId: "p1", target: "lines", ids: [(await caseLine("c2")).id], internal: false, now: NOW, actor: ACTOR, auditId: "off1",
    });
    await remove(t, "c1", "x1");
    await remove(t, "c2", "x2");
    await undoDelete(t, "x1", "r1");
    await undoDelete(t, "x2", "r2");
    expect((await caseLine("c1")).internal).toBe(true);
    expect((await caseLine("c2")).internal).toBeUndefined();
  });

  test("Undo refuses another org's delete, and a plan batch that is not a delete", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m-other", organizationId: OTHER, userId: USER, role: "member" });
    });
    await plan(t, ["li1"], "c1", "p1");
    await remove(t, "c2", "x2");
    await expect(undoDelete(t, "x2", "r1", OTHER)).rejects.toThrow(/not found/i);
    await expect(undoDelete(t, "p1", "r2")).rejects.toThrow(/not found/i);
  });

  test("an EMPTY case's Undo still reports recreated (restored 0): the case is back", async () => {
    const t = makeT();
    await seed(t);
    await remove(t, "c2", "x2");
    expect(await undoDelete(t, "x2", "r2")).toEqual({ id: "c2", restored: 0, skipped: 0, recreated: true, parentSealed: false });
    expect(await containerById(t, "c2")).not.toBeNull();
  });

  test("a case deleted from under a parent that is sealed NOW comes back at the top level and says so", async () => {
    const t = makeT();
    await seed(t);
    await update(t, "c1", { parentContainerId: "c2" }, "n1");
    await remove(t, "c1", "x1");
    await seal(t, "c2", "s1");
    const r = await undoDelete(t, "x1", "r1");
    expect(r).toMatchObject({ recreated: true, parentSealed: true });
    expect((await containerById(t, "c1"))?.parentContainerId).toBeUndefined();
  });

  test("Undo refuses when the version the case was on is gone", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectVersions", { id: "v-gone", organizationId: ORG, projectId: "p1", number: 2, contentState: "ready", createdAt: NOW, createdById: USER });
      const c = await ctx.db.query("projectContainers").withIndex("by_cuid", (q) => q.eq("id", "c1")).unique();
      await ctx.db.patch(c!._id, { versionId: "v-gone" });
    });
    await remove(t, "c1", "x1");
    await t.run(async (ctx) => {
      const v = await ctx.db.query("projectVersions").withIndex("by_cuid", (q) => q.eq("id", "v-gone")).unique();
      await ctx.db.delete(v!._id);
    });
    await expect(undoDelete(t, "x1", "r1")).rejects.toThrow(/no longer exists/i);
    expect(await containerById(t, "c1")).toBeNull();
  });

  test("a case inside a SEALED parent cannot be deleted (parent-side seal)", async () => {
    const t = makeT();
    await seed(t);
    await update(t, "c1", { parentContainerId: "c2" }, "n1");
    await seal(t, "c2", "s1");
    await expect(remove(t, "c1", "x1")).rejects.toThrow(/sealed/i);
    expect(await containerById(t, "c1")).not.toBeNull();
  });

  test("a legacy case with no versionId still returns its lines to Unplanned (live version fallback)", async () => {
    const t = makeT();
    await seed(t);
    await plan(t, ["li1"], "c1", "p1");
    await t.run(async (ctx) => {
      const c = await ctx.db.query("projectContainers").withIndex("by_cuid", (q) => q.eq("id", "c1")).unique();
      await ctx.db.patch(c!._id, { versionId: undefined });
    });
    await remove(t, "c1", "x1");
    expect((await lineById(t, "li1"))?.plannedContainerId).toBeUndefined();
  });
});

describe("plan write: changes, skips", () => {
  test("returns each line's previous case, treats a re-plan into the same case as a no-op", async () => {
    const t = makeT();
    await seed(t);
    await plan(t, ["li1"], "c1", "p1");
    const r = await plan(t, ["li1", "li2", "li3"], "c1", "p2");
    expect(r.updated).toBe(2);
    expect(r.changes).toEqual([{ lineItemId: "li2", from: null }, { lineItemId: "li3", from: null }]);
  });

  test("skips a line with a packed unit (packed wins) and reports it", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItemUnits", {
        id: "u1", organizationId: ORG, lineItemId: "li1", ordinal: 1, containerId: "c3", status: "CONFIRMED", createdAt: NOW, updatedAt: NOW,
      } as never);
    });
    const r = await plan(t, ["li1", "li2"], "c1", "p1");
    expect(r.skipped).toEqual([{ lineItemId: "li1", reason: "PACKED" }]);
    expect(r.updated).toBe(1);
    expect((await lineById(t, "li1"))?.plannedContainerId).toBeUndefined();
  });

  test("skips a line that belongs to another job (same-org, different project)", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", {
        id: "foreign", organizationId: ORG, projectId: "p2", versionId: "v-p2", lineageId: "foreign",
        type: "EQUIPMENT", quantity: 1, sortOrder: 5, createdAt: NOW, updatedAt: NOW,
      });
    });
    const r = await plan(t, ["foreign"], "c1", "p1");
    expect(r.skipped).toEqual([{ lineItemId: "foreign", reason: "OTHER_JOB" }]);
    expect((await lineById(t, "foreign"))?.plannedContainerId).toBeUndefined();
  });

  test("a line in another org is ignored, never moved", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", {
        id: "alien", organizationId: OTHER, projectId: "px", versionId: "vx", lineageId: "alien",
        type: "EQUIPMENT", quantity: 1, sortOrder: 5, createdAt: NOW, updatedAt: NOW,
      });
    });
    const r = await plan(t, ["alien"], "c1", "p1");
    expect(r).toMatchObject({ updated: 0, changes: [], skipped: [] });
    expect((await lineById(t, "alien"))?.plannedContainerId).toBeUndefined();
  });
});

describe("restorePlannedContainersNative", () => {
  /** Undo takes ONLY the forward call's batch id (its `auditId`): no prior values from the client. */
  const restore = (t: T, batchAuditId: string, auditId: string, orgId = ORG) =>
    t.withIdentity(asUser(orgId)).mutation(api.projectContainerPlanWrites.restorePlannedContainersNative, {
      orgId, batchAuditId, now: NOW, actor: ACTOR, auditId,
    });
  const auditRow = (t: T, id: string) =>
    t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", id)).first());

  test("the forward write records one audit row per changed line (previous + new case) plus a batch row", async () => {
    const t = makeT();
    await seed(t);
    await plan(t, ["li1"], "c1", "p1");
    await plan(t, ["li1", "li2"], "c2", "p2");
    expect((await auditRow(t, "p2:li1"))?.metadata).toMatchObject({ kind: "PLAN_LINE", batchId: "p2", from: "c1", to: "c2" });
    expect((await auditRow(t, "p2:li2"))?.metadata).toMatchObject({ kind: "PLAN_LINE", batchId: "p2", from: null, to: "c2" });
    expect((await auditRow(t, "p2"))?.metadata).toMatchObject({ kind: "PLAN_BATCH", lineItemIds: ["li1", "li2"], plannedContainerId: "c2" });
  });

  test("undoes a mixed-source bulk move line by line, with one audit row per restored line", async () => {
    const t = makeT();
    await seed(t);
    await plan(t, ["li1"], "c1", "p1");
    await plan(t, ["li2"], "c2", "p2");
    await plan(t, ["li1", "li2", "li3"], "c3", "p3");
    const r = await restore(t, "p3", "r1");
    expect(r).toEqual({ restored: 3, skipped: 0 });
    expect(await auditRow(t, "r1:li1")).toMatchObject({ metadata: { undoOf: "p3", from: "c3", to: "c1" } });
    expect(await auditRow(t, "r1:li3")).toMatchObject({ metadata: { undoOf: "p3", from: "c3", to: null } });
    await expect(restore(t, "p3", "r2")).rejects.toThrow(/already undone/i); // a batch undoes once
    expect((await lineById(t, "li1"))?.plannedContainerId).toBe("c1");
    expect((await lineById(t, "li2"))?.plannedContainerId).toBe("c2");
    expect((await lineById(t, "li3"))?.plannedContainerId).toBeUndefined();
  });

  test("leaves a line alone that someone changed since (exact, never clobbers)", async () => {
    const t = makeT();
    await seed(t);
    await plan(t, ["li1", "li2"], "c1", "p1");
    await plan(t, ["li2"], "c2", "p2"); // a later edit
    const r = await restore(t, "p1", "r1");
    expect(r).toEqual({ restored: 1, skipped: 1 });
    expect((await lineById(t, "li2"))?.plannedContainerId).toBe("c2");
  });

  test("is not a way around a seal (leaving or returning to a sealed case)", async () => {
    const t = makeT();
    await seed(t);
    await plan(t, ["li1"], "c1", "p1");
    await plan(t, ["li1"], "c2", "p2");
    await seal(t, "c1", "s1"); // the case it would return to
    await expect(restore(t, "p2", "r1")).rejects.toThrow(/sealed/i); // never a silent "Undone"
    await unseal(t, "c1", "u1");
    await seal(t, "c2", "s2"); // the case it would leave
    await expect(restore(t, "p2", "r2")).rejects.toThrow(/sealed/i);
    expect((await lineById(t, "li1"))?.plannedContainerId).toBe("c2");
  });

  test("another org cannot undo this org's batch (NOT_FOUND, nothing changes)", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m-other", organizationId: OTHER, userId: USER, role: "member" });
    });
    await plan(t, ["li1"], "c1", "p1");
    await expect(restore(t, "p1", "r1", OTHER)).rejects.toThrow(/not found/i);
    expect((await lineById(t, "li1"))?.plannedContainerId).toBe("c1");
  });

  test("a made-up batch id, or an audit row that is not a plan batch, is refused", async () => {
    const t = makeT();
    await seed(t);
    await seal(t, "c1", "s1"); // writes an audit row that is NOT a plan batch
    await expect(restore(t, "nope", "r1")).rejects.toThrow(/not found/i);
    await expect(restore(t, "s1", "r2")).rejects.toThrow(/not found/i);
  });
});

describe("seal from the parent side (review fix 1)", () => {
  const create = (t: T, id: string, parentContainerId: string | undefined, auditId: string) =>
    t.withIdentity(asUser(ORG)).mutation(api.projectContainersWrites.createNative, {
      id, orgId: ORG, projectId: "p1", kind: "CUSTOM", label: id, parentContainerId, now: NOW, actor: ACTOR, auditId,
    });

  test("moving a case INTO a sealed parent is rejected; allowed after unseal", async () => {
    const t = makeT();
    await seed(t);
    await seal(t, "c2", "s1");
    await expect(update(t, "c1", { parentContainerId: "c2" }, "n1")).rejects.toThrow(/sealed/i);
    expect((await containerById(t, "c1"))?.parentContainerId).toBeUndefined();
    await unseal(t, "c2", "u1");
    await expect(update(t, "c1", { parentContainerId: "c2" }, "n2")).resolves.toEqual({ ok: true });
  });

  test("taking a case OUT of a sealed parent is rejected", async () => {
    const t = makeT();
    await seed(t);
    await update(t, "c1", { parentContainerId: "c2" }, "n1");
    await seal(t, "c2", "s1");
    await expect(update(t, "c1", { parentContainerId: null }, "n2")).rejects.toThrow(/sealed/i);
    await expect(update(t, "c1", { parentContainerId: "c3" }, "n3")).rejects.toThrow(/sealed/i);
    expect((await containerById(t, "c1"))?.parentContainerId).toBe("c2");
  });

  test("creating a case INSIDE a sealed one is rejected", async () => {
    const t = makeT();
    await seed(t);
    await seal(t, "c1", "s1");
    await expect(create(t, "c9", "c1", "k1")).rejects.toThrow(/sealed/i);
    expect(await containerById(t, "c9")).toBeNull();
    await unseal(t, "c1", "u1");
    await expect(create(t, "c9", "c1", "k2")).resolves.toMatchObject({ id: "c9" });
  });
});

describe("restore: no replay (ABA), packed-skip, cancelled units (review fixes 2 and 5)", () => {
  const restore = (t: T, batchAuditId: string, auditId: string) =>
    t.withIdentity(asUser(ORG)).mutation(api.projectContainerPlanWrites.restorePlannedContainersNative, {
      orgId: ORG, batchAuditId, now: NOW, actor: ACTOR, auditId,
    });

  test("B1, undo, B2, then a SECOND undo of B1 refuses and leaves B2's plan alone", async () => {
    const t = makeT();
    await seed(t);
    await plan(t, ["li1"], "c1", "b1");
    await restore(t, "b1", "r1"); // li1 back to unplanned
    await plan(t, ["li1"], "c1", "b2"); // the same case again: the line looks exactly as b1 left it
    await expect(restore(t, "b1", "r2")).rejects.toThrow(/already undone/i);
    expect((await lineById(t, "li1"))?.plannedContainerId).toBe("c1");
  });

  test("a line packed since is left alone by the restore (packed wins)", async () => {
    const t = makeT();
    await seed(t);
    await plan(t, ["li1", "li2"], "c1", "b1");
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItemUnits", {
        id: "u1", organizationId: ORG, lineItemId: "li1", ordinal: 1, containerId: "c3", status: "CONFIRMED", createdAt: NOW, updatedAt: NOW,
      } as never);
    });
    expect(await restore(t, "b1", "r1")).toEqual({ restored: 1, skipped: 1 });
    expect((await lineById(t, "li1"))?.plannedContainerId).toBe("c1");
  });

  test("B1 (c1) then B2 (c1→c2) then B3 (c2→c1): the stale B1 undo is refused, not replayed (newer PLAN_LINE row)", async () => {
    const t = makeT();
    await seed(t);
    await plan(t, ["li1"], "c1", "b1");
    await plan(t, ["li1"], "c2", "b2");
    await plan(t, ["li1"], "c1", "b3"); // the line looks EXACTLY as b1 left it
    expect(await restore(t, "b1", "r1")).toEqual({ restored: 0, skipped: 1 });
    expect((await lineById(t, "li1"))?.plannedContainerId).toBe("c1");
    // The newest batch still undoes (back to c2).
    expect(await restore(t, "b3", "r3")).toEqual({ restored: 1, skipped: 0 });
    expect((await lineById(t, "li1"))?.plannedContainerId).toBe("c2");
  });

  test("a plan write carries up to 500 lines, its Undo restores all 500, and 501 is refused", async () => {
    const t = makeT();
    await seed(t);
    const ids = Array.from({ length: 500 }, (_, i) => `m${i}`);
    await t.run(async (ctx) => {
      for (const id of ids) {
        await ctx.db.insert("projectLineItems", { id, organizationId: ORG, projectId: "p1", versionId: V1, lineageId: id, type: "EQUIPMENT", quantity: 1, sortOrder: 9, createdAt: NOW, updatedAt: NOW });
      }
    });
    expect((await plan(t, ids, "c1", "big")).updated).toBe(500);
    expect(await restore(t, "big", "rbig")).toEqual({ restored: 500, skipped: 0 });
    await expect(plan(t, [...ids, "li1"], "c1", "toobig")).rejects.toThrow();
    // A real 500-line write + 500-line Undo in convex-test takes ~8 s under CI load,
    // past vitest's 5 s default — the work is the point of the test, so give it room.
  }, 30_000);

  test("a cancelled unit in a case does not count as packed", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItemUnits", {
        id: "u1", organizationId: ORG, lineItemId: "li1", ordinal: 1, containerId: "c3", status: "CANCELLED", createdAt: NOW, updatedAt: NOW,
      } as never);
    });
    expect((await plan(t, ["li1"], "c1", "p1")).updated).toBe(1);
  });
});

describe("unplanning is one job at a time", () => {
  test("lines of a second job in the same call are skipped OTHER_JOB", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { id: "p2", organizationId: ORG, projectNumber: "P-2", name: "Two", total: 0, liveVersionId: "v-p2", createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("projectVersions", { id: "v-p2", organizationId: ORG, projectId: "p2", number: 1, contentState: "ready", createdAt: NOW, createdById: USER });
      await ctx.db.insert("projectLineItems", {
        id: "lx", organizationId: ORG, projectId: "p2", versionId: "v-p2", lineageId: "lx",
        type: "EQUIPMENT", quantity: 1, sortOrder: 5, plannedContainerId: "zz", createdAt: NOW, updatedAt: NOW,
      });
    });
    await plan(t, ["li1"], "c1", "p1");
    const r = await plan(t, ["li1", "lx"], null, "p2");
    expect(r.skipped).toEqual([{ lineItemId: "lx", reason: "OTHER_JOB" }]);
    expect((await lineById(t, "lx"))?.plannedContainerId).toBe("zz");
  });
});
