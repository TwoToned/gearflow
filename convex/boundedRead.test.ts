// @vitest-environment node
//
// The fail-closed bounded read: a write that must see a whole child set REFUSES past its cap, never works on a
// truncated set. The helper is proven against a real table with a small limit; each cap site is pinned so a
// future edit cannot quietly put a bare `.collect()` or `.take()` back.
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import schema from "./schema";
import { readAllOrRefuse, TOO_MANY_ROWS } from "./lib/boundedRead";

const modules = import.meta.glob("./**/*.ts");

async function seed(t: ReturnType<typeof convexTest>, n: number) {
  await t.run(async (ctx) => {
    for (let i = 0; i < n; i++) await ctx.db.insert("projectManagers", { id: `pm${i}`, organizationId: "o", projectId: "p", userId: `u${i}` });
  });
}

describe("readAllOrRefuse", () => {
  test("returns every row at the cap", async () => {
    const t = convexTest(schema, modules);
    await seed(t, 3);
    const rows = await t.run((ctx) => readAllOrRefuse(ctx.db.query("projectManagers").withIndex("by_projectId", (q) => q.eq("projectId", "p")), 3, "These rows"));
    expect(rows).toHaveLength(3);
  });

  test("refuses with TOO_MANY_ROWS one past the cap instead of truncating", async () => {
    const t = convexTest(schema, modules);
    await seed(t, 4);
    await expect(
      t.run((ctx) => readAllOrRefuse(ctx.db.query("projectManagers").withIndex("by_projectId", (q) => q.eq("projectId", "p")), 3, "These rows")),
    ).rejects.toMatchObject({ data: { code: TOO_MANY_ROWS } });
  });
});

describe("every capped write read goes through the helper with its named bound", () => {
  const SITES: Array<[string, string[]]> = [
    ["./kitMemberWrites.ts", ["MAX_LINE_CHILDREN", "MAX_KIT_MEMBER_ROWS", "MAX_ASSET_CLAIMS"]],
    ["./lib/kitMemberUndo.ts", ["MAX_KIT_MEMBER_ROWS"]],
    ["./lineItemDuplicateWrites.ts", ["MAX_UNITS_PER_LINE"]],
    ["./lineItemWrites.ts", ["MAX_UNITS_PER_LINE", "MAX_MODEL_ACCESSORIES"]],
    ["./projectRetimeWrites.ts", ["MAX_CREW_CALLS_PER_JOB", "MAX_SHIFTS_PER_CALL"]],
  ];
  test.each(SITES)("%s", (file, constants) => {
    const src = readFileSync(new URL(file, import.meta.url), "utf8");
    for (const c of constants) expect(src).toMatch(new RegExp(`readAllOrRefuse\\([^;]*${c}`));
  });
});
