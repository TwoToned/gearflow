// @vitest-environment node
//
// convex/userScanPreferences.ts: the scanner run's remembered settings (scanner plan §6b). The caller's ids come
// from the verified token, a second save updates in place, null clears a field, and every change writes one audit
// row with before / after.
import { convexTest } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const NOW = 1_700_000_000_000;
const asUser = { subject: "user_1", orgId: ORG };
const asOther = { subject: "user_2", orgId: ORG };
const asOtherOrg = { subject: "user_1", orgId: "org_2" };

function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}

let n = 0;
const ids = () => ({ id: `row${++n}`, auditId: `audit${n}`, now: NOW + n });

describe("userScanPreferences", () => {
  test("nothing saved reads null", async () => {
    const t = makeT();
    expect(await t.withIdentity(asUser).query(api.userScanPreferences.get, {})).toBeNull();
  });

  test("saves, updates in place, and null clears one field", async () => {
    const t = makeT();
    const me = t.withIdentity(asUser);
    await me.mutation(api.userScanPreferences.setNative, { ...ids(), checkMode: "batch" });
    await me.mutation(api.userScanPreferences.setNative, { ...ids(), accessoryChoice: "item" });
    expect(await me.query(api.userScanPreferences.get, {})).toEqual({ checkMode: "batch", accessoryChoice: "item" });

    await me.mutation(api.userScanPreferences.setNative, { ...ids(), accessoryChoice: null });
    expect(await me.query(api.userScanPreferences.get, {})).toEqual({ checkMode: "batch", accessoryChoice: undefined });

    const rows = await t.run((ctx) => ctx.db.query("userScanPreferences").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ organizationId: ORG, userId: "user_1" });
  });

  test("each change writes one audit row with before and after; a no-op writes none", async () => {
    const t = makeT();
    const me = t.withIdentity(asUser);
    await me.mutation(api.userScanPreferences.setNative, { ...ids(), checkMode: "inline" });
    await me.mutation(api.userScanPreferences.setNative, { ...ids(), checkMode: "inline" });
    const logs = await t.run((ctx) => ctx.db.query("activityLogs").collect());
    const mine = logs.filter((l) => l.entityType === "userScanPreferences");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ organizationId: ORG, userId: "user_1" });
    expect(mine[0]!.details).toEqual({ before: { checkMode: undefined, accessoryChoice: undefined }, after: { checkMode: "inline", accessoryChoice: undefined } });
  });

  test("another member and another org never see the row", async () => {
    const t = makeT();
    await t.withIdentity(asUser).mutation(api.userScanPreferences.setNative, { ...ids(), accessoryChoice: "all" });
    expect(await t.withIdentity(asOther).query(api.userScanPreferences.get, {})).toBeNull();
    expect(await t.withIdentity(asOtherOrg).query(api.userScanPreferences.get, {})).toBeNull();
  });

  test("a client-named org that is not the token's org is refused", async () => {
    const t = makeT();
    await expect(
      t.withIdentity(asUser).mutation(api.userScanPreferences.setNative, { ...ids(), orgId: "org_2", checkMode: "ask" }),
    ).rejects.toThrow(/organization mismatch/);
    await expect(t.withIdentity(asUser).query(api.userScanPreferences.get, { orgId: "org_2" })).rejects.toThrow(/organization mismatch/);
  });
});
