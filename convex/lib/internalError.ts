import { ConvexError } from "convex/values";

/**
 * What an unexpected throw in a public Convex function becomes (`convex/lib/functions.ts`
 * applies it to every handler). A plain module with no server import, so the browser and
 * the Next server read the same code and shape (`src/lib/convex-server-error.ts`).
 */

/** The `code` of a ConvexError made from an unexpected throw. */
export const INTERNAL_ERROR_CODE = "INTERNAL_ERROR";

/** How much of the original message travels to the browser. */
export const INTERNAL_DETAIL_MAX = 500;

export type InternalErrorData = {
  code: typeof INTERNAL_ERROR_CODE;
  message: string;
  ref: string;
  detail: string;
};

/** A short reference for one failure: printed to the user and logged beside the stack. */
function newRef(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** What an unexpected throw becomes; a ConvexError is returned as it is. */
export function toReportableError(e: unknown): unknown {
  if (e instanceof ConvexError) return e;
  const ref = newRef();
  const detail = (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).slice(0, INTERNAL_DETAIL_MAX);
  console.error(`[internal error ref ${ref}]`, e);
  const data: InternalErrorData = {
    code: INTERNAL_ERROR_CODE,
    message: `Something went wrong on our side (ref ${ref}). Please try again, and contact support if it keeps happening.`,
    ref,
    detail,
  };
  return new ConvexError(data);
}
