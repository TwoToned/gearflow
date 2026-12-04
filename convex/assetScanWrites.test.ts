// @vitest-environment node
// A16: scanning the asset page's own tag confirms it (one SCAN_VERIFY log row) with an exact Undo.
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { pickLastScan } from "./lib/lastScan";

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
const ME = { userId: "u1", userName: "Alice" };
const asMe = (t: T) => t.withIdentity({ subject: ME.userId, orgId: ORG });

async function seed(t: T, role = "member") {
  await t.run(async (ctx) => {
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "TAG-1", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("assets", { id: "a2", organizationId: "org_2", modelId: "m1", assetTag: "TAG-2", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("members", { id: "mem1", organizationId: ORG, userId: ME.userId, role });
  });
}
const confirm = (t: T, over: Record<string, unknown> = {}) =>
  asMe(t).mutation(api.assetScanWrites.confirmNative, { orgId: ORG, assetId: "a1", scanId: "s1", auditId: "au1", now: NOW, actor: ME, ...over } as never);
const undo = (t: T, over: Record<string, unknown> = {}) =>
  asMe(t).mutation(api.assetScanWrites.undoConfirmNative, { orgId: ORG, assetId: "a1", forwardAuditId: "au1", now: NOW, actor: ME, ...over } as never);
const logs = (t: T) => t.run((ctx) => ctx.db.query("assetScanLogs").collect());

describe("assetScanWrites.confirmNative", () => {
  test("writes one SCAN_VERIFY row that becomes the Last scan", async () => {
    const t = makeT();
    await seed(t);
    await confirm(t, { location: "Warehouse A / B2" });
    const rows = await logs(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ assetId: "a1", action: "SCAN_VERIFY", scannedById: "u1", location: "Warehouse A / B2" });
    expect(pickLastScan(rows as never, [])).toMatchObject({ byId: "u1", where: "Warehouse A / B2", what: "Scanned to verify" });
  });

  test("another org's asset is refused, nothing is written", async () => {
    const t = makeT();
    await seed(t);
    await expect(confirm(t, { assetId: "a2" })).rejects.toThrow(/not found/i);
    expect(await logs(t)).toHaveLength(0);
  });

  test("a role without warehouse:check_in is refused", async () => {
    const t = makeT();
    await seed(t, "viewer");
    await expect(confirm(t)).rejects.toThrow(/insufficient permissions/i);
    expect(await logs(t)).toHaveLength(0);
  });

  test("the location is bounded", async () => {
    const t = makeT();
    await seed(t);
    await expect(confirm(t, { location: "x".repeat(201) })).rejects.toThrow();
  });
});

describe("assetScanWrites.undoConfirmNative", () => {
  test("removes exactly that row, once", async () => {
    const t = makeT();
    await seed(t);
    await confirm(t);
    await confirm(t, { scanId: "s2", auditId: "au2" });
    await undo(t);
    expect((await logs(t)).map((r) => r.id)).toEqual(["s2"]);
    await expect(undo(t)).rejects.toThrow(/already undone/i);
  });

  test("only the author may undo, and a different asset id is refused", async () => {
    const t = makeT();
    await seed(t);
    await confirm(t);
    await t.run((ctx) => ctx.db.insert("members", { id: "mem9", organizationId: ORG, userId: "u9", role: "member" }));
    await expect(
      t.withIdentity({ subject: "u9", orgId: ORG }).mutation(api.assetScanWrites.undoConfirmNative, { orgId: ORG, assetId: "a1", forwardAuditId: "au1", now: NOW, actor: { userId: "u9", userName: "Eve" } }),
    ).rejects.toThrow(/only the person/i);
    await expect(undo(t, { assetId: "a2" })).rejects.toThrow(/not found/i);
    expect(await logs(t)).toHaveLength(1);
  });

  test("refuses, and spends no marker, when the log row is already gone", async () => {
    const t = makeT();
    await seed(t);
    await confirm(t);
    await t.run(async (ctx) => { const r = await ctx.db.query("assetScanLogs").first(); await ctx.db.delete(r!._id); });
    await expect(undo(t)).rejects.toThrow(/no longer on record/i);
  });
});
