// @vitest-environment node
// A10: an asset's optional owner (a member OR free text; neither = Owned). Bounds and the
// member org-check are server-side, and the owner is part of the exact edit Undo.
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
type T = ReturnType<typeof makeT>;
const ORG = "org_1";
const NOW = 1_700_000_000_000;
const SERVICE = { subject: "gearflow-service", svc: true };
const ME = { userId: "u1", userName: "Alice" };

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "TAG-1", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("members", { id: "mem1", organizationId: ORG, userId: "u2", role: "member" });
    await ctx.db.insert("members", { id: "mem9", organizationId: "org_2", userId: "u9", role: "member" });
  });
}
const update = (t: T, set: Record<string, unknown>, auditId = "e1", clear: string[] = []) =>
  t.withIdentity(SERVICE).mutation(api.assetWrites.updateNative, { id: "a1", orgId: ORG, set: set as never, clear, actor: ME, auditId, now: NOW });
const get = (t: T) => t.run((ctx) => ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a1")).first());

describe("asset owner", () => {
  test("free text and a member owner are stored; clearing returns the unit to Owned", async () => {
    const t = makeT();
    await seed(t);
    await update(t, { ownerName: "Sub-hire (Chameleon)" });
    expect((await get(t))?.ownerName).toBe("Sub-hire (Chameleon)");
    await update(t, { ownerUserId: "u2" }, "e2", ["ownerName"]);
    expect(await get(t)).toMatchObject({ ownerUserId: "u2" });
    expect((await get(t))?.ownerName).toBeUndefined();
    await update(t, {}, "e3", ["ownerUserId"]);
    expect((await get(t))?.ownerUserId).toBeUndefined();
  });

  test("a user who is not a member of THIS org is refused (cross-org), and nothing changes", async () => {
    const t = makeT();
    await seed(t);
    await expect(update(t, { ownerUserId: "u9" })).rejects.toThrow(/not a member/);
    await expect(update(t, { ownerUserId: "nobody" }, "e2")).rejects.toThrow(/not a member/);
    expect((await get(t))?.ownerUserId).toBeUndefined();
  });

  test("the free text is bounded server-side", async () => {
    const t = makeT();
    await seed(t);
    await expect(update(t, { ownerName: "x".repeat(201) })).rejects.toThrow();
    expect((await get(t))?.ownerName).toBeUndefined();
  });

  test("the owner is in the exact Undo, and the Undo refuses once it changed since", async () => {
    const t = makeT();
    await seed(t);
    await update(t, { ownerName: "Chameleon" }, "e1");
    await update(t, { ownerName: "Someone else" }, "e2");
    await expect(
      t.withIdentity(SERVICE).mutation(api.assetWrites.undoUpdateNative, { id: "a1", orgId: ORG, auditId: "e1", actor: ME, now: NOW }),
    ).rejects.toThrow();
    expect((await get(t))?.ownerName).toBe("Someone else");
    await t.withIdentity(SERVICE).mutation(api.assetWrites.undoUpdateNative, { id: "a1", orgId: ORG, auditId: "e2", actor: ME, now: NOW });
    expect((await get(t))?.ownerName).toBe("Chameleon");
  });
});
