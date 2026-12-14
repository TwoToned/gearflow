// @vitest-environment node
//
// The audit log → PostHog export (convex/posthogExport.ts): inert without a
// key, starts from NOW (no back-fill), sends new rows as ONE batch per page,
// advances its cursor only after PostHog accepts, and resends after a failure.
import { convexTest, type TestConvex } from "convex-test";
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import schema from "./schema";
import { internal } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;

async function audit(t: T, id: string, over: Record<string, unknown> = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("activityLogs", {
      id,
      organizationId: "org_A",
      action: "CHECK_OUT",
      entityType: "asset",
      entityId: "asset_1",
      entityName: "LX-04",
      userId: "user_1",
      userName: "Sam",
      summary: "Checked out item on project",
      projectId: "p1",
      createdAt: Date.now(),
      ...over,
    } as never);
  });
}

describe("posthogExport.run", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    process.env.POSTHOG_KEY = "phc_test";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.POSTHOG_KEY;
  });

  test("is inert without POSTHOG_KEY", async () => {
    delete process.env.POSTHOG_KEY;
    const t = convexTest(schema, modules);
    await audit(t, "a1");
    expect(await t.action(internal.posthogExport.run, {})).toEqual({ sent: 0, skipped: "no POSTHOG_KEY" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("the first run starts from now: history is never back-filled", async () => {
    const t = convexTest(schema, modules);
    await audit(t, "old");
    expect(await t.action(internal.posthogExport.run, {})).toMatchObject({ skipped: "cursor initialised" });
    expect(await t.action(internal.posthogExport.run, {})).toEqual({ sent: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("sends new rows as one named-event batch and does not resend them", async () => {
    const t = convexTest(schema, modules);
    await t.action(internal.posthogExport.run, {});
    await audit(t, "a1");
    await audit(t, "a2", { entityType: "project", action: "STATUS_CHANGE", details: { changes: [{ field: "status", from: "QUOTED", to: "CONFIRMED" }] } });
    expect(await t.action(internal.posthogExport.run, {})).toEqual({ sent: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://us.i.posthog.com/batch/");
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.api_key).toBe("phc_test");
    expect(body.batch.map((e: { event: string }) => e.event)).toEqual(["gear_deployed", "job_status_changed"]);
    expect(body.batch[0]).toMatchObject({ distinct_id: "user_1", properties: { $groups: { organization: "org_A" } } });
    expect(await t.action(internal.posthogExport.run, {})).toEqual({ sent: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("a PostHog failure keeps the cursor, so the next run resends the page", async () => {
    const t = convexTest(schema, modules);
    await t.action(internal.posthogExport.run, {});
    await audit(t, "a1");
    fetchMock.mockResolvedValueOnce(new Response("down", { status: 503 }));
    await expect(t.action(internal.posthogExport.run, {})).rejects.toThrow(/503/);
    expect(await t.action(internal.posthogExport.run, {})).toEqual({ sent: 1 });
  });
});
