// @vitest-environment node
//
// convex/lib/functions.ts: a public function's unexpected throw (anything but a ConvexError)
// leaves the deployment as ConvexError({ code: "INTERNAL_ERROR", message, ref, detail }), which
// production does not mask, so the browser can report the real cause. A ConvexError is untouched.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { describe, expect, test, vi } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { INTERNAL_DETAIL_MAX, INTERNAL_ERROR_CODE, toReportableError, type InternalErrorData } from "./lib/internalError";

const modules = import.meta.glob("./**/*.ts");

describe("toReportableError", () => {
  test("a ConvexError passes through as the same object", () => {
    const e = new ConvexError({ code: "FORBIDDEN", message: "No" });
    expect(toReportableError(e)).toBe(e);
  });

  test("a plain Error becomes an INTERNAL_ERROR with a ref, the real cause and a friendly message", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = toReportableError(new TypeError("Cannot read properties of undefined (reading 'id')"));
    expect(out).toBeInstanceOf(ConvexError);
    const data = (out as ConvexError<InternalErrorData>).data;
    expect(data.code).toBe(INTERNAL_ERROR_CODE);
    expect(data.ref).toMatch(/^[a-z0-9]+$/);
    expect(data.detail).toBe("TypeError: Cannot read properties of undefined (reading 'id')");
    expect(data.message).toContain(`ref ${data.ref}`);
    expect(data.message).not.toContain("Cannot read");
    expect(log).toHaveBeenCalledWith(`[internal error ref ${data.ref}]`, expect.any(TypeError));
    log.mockRestore();
  });

  test("the detail is capped and a thrown non-Error is stringified", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const long = (toReportableError(new Error("x".repeat(2000))) as ConvexError<InternalErrorData>).data;
    expect(long.detail.length).toBe(INTERNAL_DETAIL_MAX);
    expect((toReportableError("boom") as ConvexError<InternalErrorData>).data.detail).toBe("boom");
    log.mockRestore();
  });
});

describe("a real public function", () => {
  test("a system error inside the handler reaches the caller as INTERNAL_ERROR with the cause", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      // Two rows with one cuid: `.unique()` on by_cuid throws a plain (system) error.
      for (let i = 0; i < 2; i++) {
        await ctx.db.insert("fileUploads", { id: "dup", organizationId: "org_1", fileName: "a", fileSize: 1, mimeType: "x", storageKey: "k", url: "u", uploadedById: "u_1" });
      }
    });
    const err = await t.query(api.fileUploads.getById, { id: "dup" }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(ConvexError);
    const data = (err as ConvexError<InternalErrorData>).data;
    expect(data.code).toBe(INTERNAL_ERROR_CODE);
    expect(data.detail.length).toBeGreaterThan(0);
    log.mockRestore();
  });

  test("a ConvexError a handler throws on purpose is unchanged", async () => {
    const t = convexTest(schema, modules);
    const err = await t.query(api.fileUploads.list, { orgId: "org_1" }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(ConvexError);
    expect((err as ConvexError<string>).data).toBe("Unauthorized: authentication required.");
  });
});

describe("every Convex module builds public functions through lib/functions", () => {
  const RAW = /import\s*\{[^}]*\b(query|mutation|action)\b[^}]*\}\s*from\s*"(?:\.\.?\/)+_generated\/server"/;

  function* sources(dir: string): Generator<string> {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name !== "_generated") yield* sources(path);
      } else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) {
        yield path;
      }
    }
  }

  test("no module imports query / mutation / action from _generated/server", () => {
    const here = __dirname;
    const offenders = [...sources(here)]
      .filter((p) => !p.endsWith(join("lib", "functions.ts")))
      .filter((p) => RAW.test(readFileSync(p, "utf8").replace(/import\s+type\s*\{[^}]*\}[^;]*;/g, "")))
      .map((p) => relative(here, p));
    expect(offenders).toEqual([]);
  });
});
