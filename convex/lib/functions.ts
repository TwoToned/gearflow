/* eslint-disable no-restricted-imports -- the ONE place the raw public builders are imported */
import { action as rawAction, mutation as rawMutation, query as rawQuery } from "../_generated/server";
import { toReportableError } from "./internalError";

/**
 * The public function builders every Convex module uses: `query`, `mutation`, `action`.
 *
 * They are the generated builders with one change: a handler that throws anything that is
 * NOT a `ConvexError` (a bug, a `.unique()` that found two rows, a system error) rethrows
 * it as `ConvexError({ code: "INTERNAL_ERROR", message, ref, detail })`.
 *
 * Why: in production Convex masks a plain `Error` to `[Request ID: …] Server Error` before
 * it leaves the deployment, so the browser, PostHog and the user see nothing about what
 * failed, and the real message lives only in the dashboard's short log buffer. A
 * `ConvexError` passes through unmasked, so the browser's Convex client can send `detail`
 * to PostHog (`convex_server_error`, `src/lib/convex-server-error.ts`) while the user sees
 * only `message` (the friendly line with `ref`).
 *
 * - A `ConvexError` passes through untouched: those are written for users.
 * - The original error (with its stack) is logged with `console.error`, so the Convex log
 *   still has the full trace, tagged with the same `ref` the user sees.
 * - Internal functions keep the raw builders (`internalQuery` etc. from
 *   `_generated/server`): nothing outside the deployment calls them, and a public
 *   function that calls one is itself wrapped.
 * - It cannot see argument-validation failures: those are rejected before the handler runs.
 *
 * Importing `query` / `mutation` / `action` from `_generated/server` anywhere else is a lint
 * error, and `convex/convexErrorCapture.test.ts` fails on it too.
 */

type AnyHandler = (...args: never[]) => unknown;

function wrapHandler<H extends AnyHandler>(handler: H): H {
  const wrapped = async (...args: Parameters<H>) => {
    try {
      return await handler(...args);
    } catch (e) {
      throw toReportableError(e);
    }
  };
  return wrapped as unknown as H;
}

/** Both builder forms: a bare handler, or `{ args, returns, handler }`. */
function withErrorCapture(definition: unknown): unknown {
  if (typeof definition === "function") return wrapHandler(definition as AnyHandler);
  const def = definition as { handler: AnyHandler };
  return { ...def, handler: wrapHandler(def.handler) };
}

export const query = ((definition: unknown) =>
  (rawQuery as (d: unknown) => unknown)(withErrorCapture(definition))) as typeof rawQuery;

export const mutation = ((definition: unknown) =>
  (rawMutation as (d: unknown) => unknown)(withErrorCapture(definition))) as typeof rawMutation;

export const action = ((definition: unknown) =>
  (rawAction as (d: unknown) => unknown)(withErrorCapture(definition))) as typeof rawAction;
