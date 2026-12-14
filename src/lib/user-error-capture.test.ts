import { describe, it, expect, vi, beforeEach } from "vitest";

const capture = vi.fn();
vi.mock("@/lib/analytics", () => ({
  capture: (...a: unknown[]) => capture(...a),
  AnalyticsEvent: { UserErrorShown: "user_error_shown" },
}));
vi.mock("sonner", () => ({ toast: {} }));

import { installUserErrorCapture } from "./user-error-capture";

function fakeToast() {
  const error = vi.fn(() => "toast-id");
  return { target: { error } as never as Parameters<typeof installUserErrorCapture>[0], error };
}

describe("installUserErrorCapture", () => {
  beforeEach(() => capture.mockReset());

  it("still shows the toast and returns its id, then captures the message", () => {
    const { target, error } = fakeToast();
    installUserErrorCapture(target);
    const id = target!.error("Could not save the job", { description: "PRICING_LOCKED", id: "save" });
    expect(id).toBe("toast-id");
    expect(error).toHaveBeenCalledWith("Could not save the job", { description: "PRICING_LOCKED", id: "save" });
    expect(capture).toHaveBeenCalledWith("user_error_shown", expect.objectContaining({
      message: "Could not save the job",
      description: "PRICING_LOCKED",
      toast_id: "save",
    }));
  });

  it("installs once, cuts long text, and never breaks the toast when capture throws", () => {
    const { target, error } = fakeToast();
    installUserErrorCapture(target);
    installUserErrorCapture(target);
    capture.mockImplementationOnce(() => { throw new Error("posthog down"); });
    expect(() => target!.error("x".repeat(1000))).not.toThrow();
    target!.error("y".repeat(1000));
    expect(error).toHaveBeenCalledTimes(2);
    expect(capture).toHaveBeenCalledTimes(2);
    expect((capture.mock.calls[1][1] as { message: string }).message).toHaveLength(300);
  });
});
