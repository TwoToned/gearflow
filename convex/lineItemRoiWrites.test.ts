// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { lineCanExcludeFromRoi } from "./lineItemRoiWrites";
import { canExcludeFromRoi } from "../src/lib/roi";

const modules = import.meta.glob("./**/*.ts");
function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
const ORG = "org_1";
const OTHER = "org_2";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = (orgId: string, sub = USER) => ({ subject: sub, orgId });
const ACTOR = { userId: USER, userName: "Alice" };

async function seed(t: ReturnType<typeof convexTest>, role = "manager") {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role });
    await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    const line = (id: string, extra: Record<string, unknown> = {}) => ({ versionId: "v-p1", lineageId: id, id, organizationId: ORG, projectId: "p1", description: id, status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false, modelId: "mod1", ...extra });
    await ctx.db.insert("projectLineItems", line("a") as never);
    await ctx.db.insert("projectLineItems", line("b") as never);
    await ctx.db.insert("projectLineItems", line("custom", { modelId: undefined, isCustomItem: true }) as never);
    await ctx.db.insert("projectLineItems", line("done", { excludeFromRoi: true }) as never);
  });
}
const flag = async (t: ReturnType<typeof convexTest>, id: string) =>
  t.run(async (ctx) => (await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first())?.excludeFromRoi ?? null);

const exclude = (t: ReturnType<typeof convexTest>, ids: string[], excluded = true, orgId = ORG, sub = USER) =>
  t.withIdentity(asUser(orgId, sub)).mutation(api.lineItemRoiWrites.setRoiExclusionManyNative, {
    ids: ids.map((id) => ({ id, auditId: `au-${id}` })), orgId, excluded, actor: { userId: sub, userName: "Alice" }, now: NOW,
  });
const undo = (t: ReturnType<typeof convexTest>, ids: string[], sub = USER) =>
  t.withIdentity(asUser(ORG, sub)).mutation(api.lineItemRoiWrites.undoRoiExclusionManyNative, {
    items: ids.map((id) => ({ id, auditId: `au-${id}` })), orgId: ORG, actor: { userId: sub, userName: "Alice" }, now: NOW,
  });

describe("lineItemRoiWrites", () => {
  test("eligibility mirrors src/lib/roi canExcludeFromRoi", () => {
    const cases = [
      { modelId: "m" }, { modelId: null }, { modelId: "m", type: "SALE" }, { modelId: "m", isCustomItem: true },
      { modelId: "m", isContainerLineItem: true }, { modelId: "m", subHireId: "s" },
    ];
    for (const c of cases) expect(lineCanExcludeFromRoi(c as never)).toBe(canExcludeFromRoi(c));
  });

  test("excludes the eligible lines, names the skipped, one audit row each", async () => {
    const t = makeT();
    await seed(t);
    const res = await exclude(t, ["a", "b", "custom", "done", "nope"]);
    expect(res.changed.map((c) => c.id)).toEqual(["a", "b"]);
    expect(res.skipped.map((s) => [s.id, s.reason])).toEqual([
      ["custom", "not gear that earns ROI"], ["done", "already excluded"], ["nope", "not found"],
    ]);
    expect(await flag(t, "a")).toBe(true);
    await t.run(async (ctx) => {
      const log = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "au-a")).first();
      expect((log?.details as { fieldEdit: { before: unknown; after: unknown } }).fieldEdit).toMatchObject({ before: { excludeFromRoi: null }, after: { excludeFromRoi: true } });
    });
  });

  test("Undo restores exactly, once, and refuses after a later edit or another author", async () => {
    const t = makeT();
    await seed(t);
    await exclude(t, ["a", "b"]);
    // another author cannot undo
    const other = await undo(t, ["a"], "user_2");
    expect(other.restored).toEqual([]);
    expect(other.kept[0].reason).toMatch(/person who made/);
    // a later edit to b (someone included it again, then it is as before) -> change a, leave b
    await t.run(async (ctx) => {
      const b = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "b")).first();
      await ctx.db.patch(b!._id, { excludeFromRoi: undefined });
    });
    const res = await undo(t, ["a", "b"]);
    expect(res.restored).toEqual(["a"]);
    expect(res.kept.map((k) => k.id)).toEqual(["b"]);
    expect(await flag(t, "a")).toBeNull();
    const again = await undo(t, ["a"]);
    expect(again.kept[0].reason).toMatch(/already undone/);
  });

  test("including again is its own exact change", async () => {
    const t = makeT();
    await seed(t);
    const res = await exclude(t, ["done"], false);
    expect(res.changed.map((c) => c.id)).toEqual(["done"]);
    expect(await flag(t, "done")).toBeNull();
    await undo(t, ["done"]);
    expect(await flag(t, "done")).toBe(true);
  });

  test("refuses a cross-org caller and a role without manage_line_items", async () => {
    const t = makeT();
    await seed(t);
    await expect(exclude(t, ["a"], true, OTHER)).rejects.toThrow();
    await t.run(async (ctx) => { await ctx.db.insert("members", { id: "mv", organizationId: ORG, userId: "viewer", role: "viewer" }); });
    await expect(exclude(t, ["a"], true, ORG, "viewer")).rejects.toThrow();
    expect(await flag(t, "a")).toBeNull();
  });

  test("another org's line is not found, never edited", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", { versionId: "v-x", lineageId: "x", id: "x", organizationId: OTHER, projectId: "px", description: "x", status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false, modelId: "m" } as never);
    });
    const res = await exclude(t, ["x"]);
    expect(res.skipped[0].reason).toBe("not found");
    expect(await flag(t, "x")).toBeNull();
  });

  test("caller-minted audit id already in use is refused", async () => {
    const t = makeT();
    await seed(t);
    await exclude(t, ["a"]);
    await t.run(async (ctx) => { await ctx.db.patch((await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "a")).first())!._id, { excludeFromRoi: undefined }); });
    await expect(exclude(t, ["a"])).rejects.toThrow(/audit id/i);
  });
});
void ACTOR;
