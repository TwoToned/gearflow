import { ConvexError } from "convex/values";
import { getFunctionName, type FunctionReference } from "convex/server";
import { INTERNAL_ERROR_CODE, type InternalErrorData } from "../../convex/lib/internalError";
import { isMaskedServerError } from "@/lib/errors/convex-error-message";

/**
 * Report a Convex call that failed on the server for a reason nobody wrote for a user.
 *
 * Two kinds reach a client:
 * - `internal`: a public function threw something that was not a `ConvexError`, and
 *   `convex/lib/functions.ts` turned it into `ConvexError({ code: "INTERNAL_ERROR", ref,
 *   detail })`. `detail` is the real cause; `ref` is what the user was shown and what the
 *   Convex log line is tagged with.
 * - `masked`: a failure Convex still masked to `[Request ID: …] Server Error` (it happened
 *   before the handler ran). Only the request id is known.
 *
 * A `ConvexError` a function threw on purpose is a message for the user, never reported
 * here (the toast capture, `user_error_shown`, already sees it).
 *
 * `withServerErrorReporting` wraps a client's `query` / `mutation` / `action` so every call
 * through it reports; the error is always rethrown unchanged. The browser client
 * (`convex-provider.tsx`) and the Next server's client (`convex-op-timing.ts`) each pass
 * their own sink.
 */

const DETAIL_MAX = 300;

export type ConvexCallKind = "query" | "mutation" | "action";

export type ConvexServerErrorProps = {
  reason: "internal" | "masked";
  function: string;
  kind: ConvexCallKind;
  ref?: string;
  request_id?: string;
  detail?: string;
};

function isInternalErrorData(data: unknown): data is InternalErrorData {
  return !!data && typeof data === "object" && (data as { code?: unknown }).code === INTERNAL_ERROR_CODE;
}

function requestIdOf(message: string): string | undefined {
  return /Request ID: ([\w-]+)/.exec(message)?.[1];
}

/** The event for an error worth reporting, or null for one that is not (a user-facing ConvexError, a network error). */
export function convexServerErrorProps(
  e: unknown,
  fn: string,
  kind: ConvexCallKind,
): ConvexServerErrorProps | null {
  if (e instanceof ConvexError) {
    if (!isInternalErrorData(e.data)) return null;
    const requestId = requestIdOf(e.message);
    return {
      reason: "internal",
      function: fn,
      kind,
      ref: e.data.ref,
      detail: String(e.data.detail ?? "").slice(0, DETAIL_MAX),
      ...(requestId ? { request_id: requestId } : {}),
    };
  }
  if (e instanceof Error && isMaskedServerError(e.message)) {
    const requestId = requestIdOf(e.message);
    return { reason: "masked", function: fn, kind, ...(requestId ? { request_id: requestId } : {}) };
  }
  return null;
}

type Callable = (fn: FunctionReference<ConvexCallKind>, ...rest: never[]) => Promise<unknown>;
type ReportingClient = Partial<Record<ConvexCallKind, unknown>>;

/**
 * Wrap the named methods of a Convex client so a failed call is reported, then rethrown.
 * Mutates and returns the same instance. Reporting never throws.
 */
export function withServerErrorReporting<C extends ReportingClient>(
  client: C,
  kinds: readonly ConvexCallKind[],
  report: (props: ConvexServerErrorProps) => void,
): C {
  for (const kind of kinds) {
    const raw = client[kind] as Callable | undefined;
    if (typeof raw !== "function") continue;
    const bound = raw.bind(client) as Callable;
    const wrapped: Callable = async (fn, ...rest) => {
      try {
        return await bound(fn, ...rest);
      } catch (e) {
        try {
          const name = typeof fn === "string" ? fn : getFunctionName(fn);
          const props = convexServerErrorProps(e, name, kind);
          if (props) report(props);
        } catch {
          // reporting must never replace the real failure
        }
        throw e;
      }
    };
    (client as Record<ConvexCallKind, unknown>)[kind] = wrapped;
  }
  return client;
}
