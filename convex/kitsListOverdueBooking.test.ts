// @vitest-environment node
//
// UX sweep 6: a kit still out on a job that has passed its end date (an overdue return) still names
// that job, so the Kits list's "On a job" row does not print a dash in its On job column.
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1", USER = "user_1";
const DAY = 86_400_000, NOW = Date.UTC(2026, 11, 8);

async function seed(lineStatus: "CHECKED_OUT" | "CONFIRMED", kitStatus: "CHECKED_OUT" | "AVAILABLE") {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "mem", organizationId: ORG, userId: USER, role: "owner" });
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "K-1", name: "RF Kit", status: kitStatus, isActive: true } as never);
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "2341", name: "Gala", status: "CHECKED_OUT", isTemplate: false, liveVersionId: "v1", rentalStartDate: NOW - 5 * DAY, rentalEndDate: NOW - 2 * DAY, createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("projectLineItems", { id: "l1", organizationId: ORG, projectId: "p1", versionId: "v1", kitId: "k1", isKitChild: false, status: lineStatus, quantity: 1, createdAt: NOW, updatedAt: NOW } as never);
  });
  const page = await t.withIdentity({ subject: USER, orgId: ORG }).query(api.kitsList.listPage, { orgId: ORG, now: NOW });
  return page.items[0]?.state;
}

describe("kitsList: a kit out on an ended job", () => {
  test("still names the job it is out on", async () => {
    const state = await seed("CHECKED_OUT", "CHECKED_OUT");
    expect(state).toMatchObject({ key: "CHECKED_OUT", booking: { projectId: "p1", projectNumber: "2341", projectName: "Gala" } });
  });

  test("an ended job whose kit line is not out no longer books it", async () => {
    const state = await seed("CONFIRMED", "AVAILABLE");
    expect(state).toMatchObject({ key: "AVAILABLE", booking: null });
  });
});
