import { describe, expect, test, vi } from "vitest";
import { ConvexError } from "convex/values";
import { makeFunctionReference } from "convex/server";
import { convexServerErrorProps, withServerErrorReporting } from "./convex-server-error";

const internal = () =>
  new ConvexError({ code: "INTERNAL_ERROR", message: "Something went wrong on our side (ref abc123).", ref: "abc123", detail: "Error: boom" });

describe("convexServerErrorProps", () => {
  test("an INTERNAL_ERROR carries its ref and real cause", () => {
    const e = internal();
    e.message = "[CONVEX M(projectWrites:createNative)] [Request ID: 4bfaaa6cecc2599f] Server Error\n" + e.message;
    expect(convexServerErrorProps(e, "projectWrites:createNative", "mutation")).toEqual({
      reason: "internal",
      function: "projectWrites:createNative",
      kind: "mutation",
      ref: "abc123",
      detail: "Error: boom",
      request_id: "4bfaaa6cecc2599f",
    });
  });

  test("the detail is capped", () => {
    const e = new ConvexError({ code: "INTERNAL_ERROR", message: "x", ref: "r", detail: "y".repeat(900) });
    expect(convexServerErrorProps(e, "f", "query")?.detail).toHaveLength(300);
  });

  test("a masked server error reports its request id only", () => {
    const e = new Error("[CONVEX M(projectWrites:createNative)] [Request ID: 4bfaaa6cecc2599f] Server Error\n  Called by client");
    expect(convexServerErrorProps(e, "projectWrites:createNative", "mutation")).toEqual({
      reason: "masked",
      function: "projectWrites:createNative",
      kind: "mutation",
      request_id: "4bfaaa6cecc2599f",
    });
  });

  test("a ConvexError written for the user, or a client-side error, is not reported", () => {
    expect(convexServerErrorProps(new ConvexError({ code: "FORBIDDEN", message: "No" }), "f", "mutation")).toBeNull();
    expect(convexServerErrorProps(new ConvexError("Unauthorized"), "f", "mutation")).toBeNull();
    expect(convexServerErrorProps(new TypeError("Failed to fetch"), "f", "mutation")).toBeNull();
  });
});

describe("withServerErrorReporting", () => {
  const ref = makeFunctionReference<"mutation">("projectWrites:createNative");

  test("reports an INTERNAL_ERROR and rethrows the same error", async () => {
    const e = internal();
    const report = vi.fn();
    const client = withServerErrorReporting({ mutation: vi.fn().mockRejectedValue(e) }, ["mutation"], report);
    await expect(client.mutation(ref, {})).rejects.toBe(e);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ reason: "internal", function: "projectWrites:createNative", ref: "abc123" }));
  });

  test("passes results and arguments through, and reports nothing on success", async () => {
    const raw = vi.fn().mockResolvedValue({ ok: true });
    const report = vi.fn();
    const client = withServerErrorReporting({ mutation: raw }, ["mutation"], report);
    await expect(client.mutation(ref, { a: 1 }, { optimisticUpdate: undefined })).resolves.toEqual({ ok: true });
    expect(raw).toHaveBeenCalledWith(ref, { a: 1 }, { optimisticUpdate: undefined });
    expect(report).not.toHaveBeenCalled();
  });

  test("a reporter that throws never replaces the real failure", async () => {
    const e = internal();
    const client = withServerErrorReporting({ mutation: vi.fn().mockRejectedValue(e) }, ["mutation"], () => {
      throw new Error("posthog down");
    });
    await expect(client.mutation(ref, {})).rejects.toBe(e);
  });

  test("keeps `this` bound to the client", async () => {
    class Client {
      tag = "real";
      async query() {
        return this.tag;
      }
    }
    const client = withServerErrorReporting(new Client(), ["query"], vi.fn());
    await expect(client.query()).resolves.toBe("real");
  });
});
