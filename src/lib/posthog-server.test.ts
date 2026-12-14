import { describe, it, expect, vi, beforeEach } from "vitest";

const captureException = vi.fn();
const flush = vi.fn().mockResolvedValue(undefined);
vi.mock("posthog-node", () => ({
  PostHog: vi.fn(function () {
    return { captureException, capture: vi.fn(), flush };
  }),
}));

describe("captureServerException actor", () => {
  beforeEach(() => {
    vi.resetModules();
    captureException.mockReset();
    process.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
  });

  it("files an error under the user and their org when the request had a session", async () => {
    const { captureServerException } = await import("./posthog-server");
    await captureServerException(new Error("boom"), { route: "/x" }, { userId: "user_1", orgId: "org_1" });
    expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
      distinctId: "user_1",
      properties: { route: "/x", $groups: { organization: "org_1" } },
    });
  });

  it("falls back to the fixed `server` person without a session", async () => {
    const { captureServerException } = await import("./posthog-server");
    await captureServerException(new Error("boom"), { net: "x" });
    expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
      distinctId: "server",
      properties: { net: "x" },
    });
  });
});
