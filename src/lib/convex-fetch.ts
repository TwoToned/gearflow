import { Agent, fetch as undiciFetch } from "undici";

/**
 * The `fetch` the server-side Convex clients use: Node's own, except that an
 * idle connection is kept for five minutes instead of four seconds.
 *
 * Opening a connection to Convex costs several round trips (TCP, then TLS)
 * before the query is even sent. Node's built-in fetch closes a connection
 * after 4 s idle, so on a quiet app the first Convex call of nearly every
 * request paid for a new one. Production since the 20 Dec 2026 server move
 * (PostHog, 2027-01-02): about 430 ms or more on a new connection, about 140 ms
 * on an open one. API-key auth is that first call, so it took the whole cost.
 *
 * Five minutes outlasts an API client that polls every three. If Convex closes
 * the connection sooner, undici drops it and opens a new one, as before.
 */
export const CONVEX_KEEP_ALIVE_MS = 5 * 60 * 1000;

// One pool per PROCESS, not per module copy: Next bundles this module into
// several layers, and a connection opened by one should serve them all. Same
// globalThis pattern as `api-key-lookup-cache.ts`.
const AGENT = Symbol.for("gearflow.convexFetch.agent");

function agent(): Agent {
  const g = globalThis as unknown as Record<symbol, Agent | undefined>;
  return (g[AGENT] ??= new Agent({ keepAliveTimeout: CONVEX_KEEP_ALIVE_MS }));
}

/** The connection died under the request, as opposed to Convex answering with an error. */
function isDroppedConnection(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
  return code === "UND_ERR_SOCKET" || code === "ECONNRESET" || code === "EPIPE";
}

/**
 * A kept connection can be closed by the far end just as we write to it. A
 * query is safe to send again, so it gets one retry. A mutation may already
 * have run, so its failure surfaces, as it always has.
 */
export const convexFetch: typeof globalThis.fetch = async (input, init) => {
  const send = () =>
    undiciFetch(input as string, { ...(init as object), dispatcher: agent() }) as unknown as Promise<Response>;
  try {
    return await send();
  } catch (error) {
    if (!String(input).endsWith("/api/query") || !isDroppedConnection(error)) throw error;
    return await send();
  }
};
