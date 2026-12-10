// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";

const modules = import.meta.glob("./**/*.ts");
function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}

const ORG = "org_1";
const USER = "user_1";
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const ACTOR = { userId: USER, userName: "Alice" };
const oneDay = JSON.stringify({ weeks: 0, days: 1, weeklyRate: null, dailyRate: 90, capped: false });

/**
 * The job was priced while it had no dates (1 day), then dated for 2 days. K10 still carries its derived $90; DM3 was
 * auto-priced at the model's $0 and then typed to $120 by hand (no write clears the old breakdown).
 */
async function seed(t: ReturnType<typeof makeT>) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: "admin" });
    await ctx.db.insert("projects", {
      id: "p1", organizationId: ORG, projectNumber: "P-1", name: "Gig", status: "QUOTED", liveVersionId: "v1",
      rentalStartDate: NOW, rentalEndDate: NOW + DAY,
    });
    await ctx.db.insert("projectVersions", { id: "v1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: USER });
    await ctx.db.insert("models", { id: "mk", organizationId: ORG, name: "K10", dailyRate: 90 });
    await ctx.db.insert("models", { id: "md", organizationId: ORG, name: "DM3", dailyRate: 0 });
    await ctx.db.insert("projectLineItems", {
      id: "k10", organizationId: ORG, projectId: "p1", versionId: "v1", modelId: "mk", type: "EQUIPMENT", description: "K10",
      quantity: 1, duration: 1, unitPrice: 90, lineTotal: 90, priceBreakdown: oneDay, sortOrder: 0,
    });
    await ctx.db.insert("projectLineItems", {
      id: "dm3", organizationId: ORG, projectId: "p1", versionId: "v1", modelId: "md", type: "EQUIPMENT", description: "DM3",
      quantity: 1, duration: 1, unitPrice: 120, lineTotal: 120, sortOrder: 1,
      priceBreakdown: JSON.stringify({ weeks: 0, days: 1, weeklyRate: null, dailyRate: 0, capped: false }),
    });
  });
}

const line = (t: ReturnType<typeof makeT>, id: string) =>
  t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first());

describe("Recalculate leaves a hand-typed price alone", () => {
  test("only the line still on its derived price counts as stale", async () => {
    const t = makeT();
    await seed(t);
    const r = await t.withIdentity({ subject: USER, orgId: ORG }).query(api.lineItemWrites.projectPricingStaleness, { projectId: "p1", orgId: ORG });
    expect(r.staleLineCount).toBe(1);
  });

  test("reprices the derived line for 2 days and keeps the typed $120", async () => {
    const t = makeT();
    await seed(t);
    const r = await t.withIdentity({ subject: USER, orgId: ORG }).mutation(api.lineItemWrites.recalcAutoPricedLinesNative, {
      projectId: "p1", orgId: ORG, actor: ACTOR, auditId: "a1", now: NOW,
    });
    expect(r.linesUpdated).toBe(1);
    expect((await line(t, "k10"))?.unitPrice).toBe(180);
    expect((await line(t, "dm3"))?.unitPrice).toBe(120);
  });
});
