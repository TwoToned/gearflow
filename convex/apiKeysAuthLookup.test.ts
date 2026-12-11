// @vitest-environment node
//
// `apiKeys.authLookupByTokenHash` — the API/MCP request-auth hot path in ONE
// round trip: the key (current secret or the old one in its rotation grace
// window) plus the key's own org kill switch. It must answer exactly what the
// two queries it replaced answered, read live, and stay service-only.
import { convexTest, type TestConvex } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;

const SERVICE = { subject: "gearflow-service", svc: true };
const NOW = Date.now();

async function seedKey(t: T, over: Record<string, unknown> = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("apiKeys", {
      id: "key_1",
      organizationId: "org_A",
      name: "CI",
      prefix: "gf_live_ab12",
      tokenHash: "hash-current",
      scopes: "[]",
      isActive: true,
      actingUserId: "user_1",
      createdById: "user_1",
      createdAt: NOW,
      ...over,
    } as never);
  });
}

describe("apiKeys.authLookupByTokenHash", () => {
  test("returns the key with a null kill switch when the org has none", async () => {
    const t = convexTest(schema, modules);
    await seedKey(t);
    const r = await t.withIdentity(SERVICE).query(api.apiKeys.authLookupByTokenHash, { tokenHash: "hash-current" });
    expect(r?.key).toMatchObject({ id: "key_1", organizationId: "org_A" });
    expect(r?.apiKillSwitchAt).toBeNull();
  });

  test("returns the key's OWN org kill switch, not another org's", async () => {
    const t = convexTest(schema, modules);
    await seedKey(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("orgSettings", { organizationId: "org_A", apiKillSwitchAt: 123 });
      await ctx.db.insert("orgSettings", { organizationId: "org_B", apiKillSwitchAt: 999 });
    });
    const r = await t.withIdentity(SERVICE).query(api.apiKeys.authLookupByTokenHash, { tokenHash: "hash-current" });
    expect(r?.apiKillSwitchAt).toBe(123);
  });

  test("answers like getByTokenHash: unknown → null, previous hash only inside its window", async () => {
    const t = convexTest(schema, modules);
    await seedKey(t, { previousTokenHash: "hash-old", previousTokenHashExpiresAt: NOW + 60_000 });
    const q = (tokenHash: string) =>
      t.withIdentity(SERVICE).query(api.apiKeys.authLookupByTokenHash, { tokenHash });
    expect(await q("nope")).toBeNull();
    expect((await q("hash-old"))?.key.id).toBe("key_1");

    const t2 = convexTest(schema, modules);
    await seedKey(t2, { previousTokenHash: "hash-old", previousTokenHashExpiresAt: NOW - 1 });
    expect(
      await t2.withIdentity(SERVICE).query(api.apiKeys.authLookupByTokenHash, { tokenHash: "hash-old" }),
    ).toBeNull();
  });

  test("is service-only", async () => {
    const t = convexTest(schema, modules);
    await seedKey(t);
    await expect(
      t.withIdentity({ subject: "user_1", orgId: "org_A", role: "owner" }).query(
        api.apiKeys.authLookupByTokenHash,
        { tokenHash: "hash-current" },
      ),
    ).rejects.toThrow();
  });
});
