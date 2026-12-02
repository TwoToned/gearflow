// @vitest-environment node
//
// Lists run 3: the Kits list's Condition filter word (the kit's own stored condition; absent reads GOOD),
// and never another org's kit.
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1", OTHER = "org_2", USER = "user_1";
const asUser = { subject: USER, orgId: ORG };

describe("kitsList.listPage conditionIn", () => {
  test("filters by condition, treats an absent one as Good, and never lists another org's kit", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "mem", organizationId: ORG, userId: USER, role: "owner" });
      await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "K-1", name: "Comms", status: "AVAILABLE", isActive: true, condition: "POOR" } as never);
      await ctx.db.insert("kits", { id: "k2", organizationId: ORG, assetTag: "K-2", name: "Drums", status: "AVAILABLE", isActive: true } as never);
      await ctx.db.insert("kits", { id: "k3", organizationId: OTHER, assetTag: "K-3", name: "Foreign", status: "AVAILABLE", isActive: true, condition: "POOR" } as never);
    });
    const q = t.withIdentity(asUser);
    const poor = await q.query(api.kitsList.listPage, { orgId: ORG, conditionIn: ["POOR"] });
    expect(poor.items.map((k) => k.assetTag)).toEqual(["K-1"]);
    const good = await q.query(api.kitsList.listPage, { orgId: ORG, conditionIn: ["GOOD"] });
    expect(good.items.map((k) => k.assetTag)).toEqual(["K-2"]);
  });
});
