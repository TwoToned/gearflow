import { describe, it, expect, vi, beforeEach } from "vitest";

const query = vi.fn();
vi.mock("@/lib/convex-client", () => ({
  getConvexClient: async () => ({ query }),
  withConvexReadRetry: <T>(run: () => Promise<T>) => run(),
}));

import { getProjectsByIds } from "@/lib/projects-read";

describe("getProjectsByIds", () => {
  beforeEach(() => query.mockReset());

  it("reads every project in ONE round trip, deduped, keyed by id", async () => {
    query.mockResolvedValue([
      { id: "p1", organizationId: "org1" },
      { id: "p2", organizationId: "org1" },
    ]);
    const map = await getProjectsByIds("org1", ["p1", "p2", "p1", "p3"]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual({ orgId: "org1", ids: ["p1", "p2", "p3"] });
    expect([...map.keys()]).toEqual(["p1", "p2"]);
    expect(map.has("p3")).toBe(false);
  });

  it("makes no call for an empty list", async () => {
    expect((await getProjectsByIds("org1", [])).size).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });
});
