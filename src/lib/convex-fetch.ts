import { Agent, fetch as undiciFetch } from "undici";

/**
 * The `fetch` the server-side Convex clients use: Node's own, except that
 * connections to Convex are kept open and in use.
 *
 * Opening a connection to Convex costs several round trips (TCP, then TLS)
 * before the query is even sent. Production since the 20 Dec 2026 server move
 * (PostHog, 2027-01-02): about 430 ms or more on a new connection, about 140 ms
 * on an open one. Node's built-in fetch closes a connection after 4 s idle, so
 * on a quiet app the first Convex call of nearly every request paid for a new
 * one. API-key auth is that first call, so it took the whole cost.
 *
 * Keeping our end open is not enough: Convex's end hangs up too. Live on
 * 2027-01-02, connections were still good after 1 minute idle and gone after 3,
 * which is how often the always-on API client calls. So a small request goes
 * out every {@link CONVEX_WARM_INTERVAL_MS} to keep them in use.
 */
export const CONVEX_KEEP_ALIVE_MS = 5 * 60 * 1000;
export const CONVEX_WARM_INTERVAL_MS = 30 * 1000;
/** Two API keys polling together, each making a check plus its stamp or its rate-limit call. */
export const CONVEX_WARM_CONNECTIONS = 4;

// One pool and one timer per PROCESS, not per module copy: Next bundles this
// module into several layers, and a connection opened by one should serve them
// all. Same globalThis pattern as `api-key-lookup-cache.ts`.
type Pool = { agent: Agent; warming: boolean };
const POOL = Symbol.for("gearflow.convexFetch.pool");

function pool(): Pool {
  const g = globalThis as unknown as Record<symbol, Pool | undefined>;
  return (g[POOL] ??= { agent: new Agent({ keepAliveTimeout: CONVEX_KEEP_ALIVE_MS }), warming: false });
}

/** One unauthenticated `GET /version`: no Convex function runs and no data is read. */
async function touchConnection(origin: string): Promise<void> {
  try {
    const res = await undiciFetch(`${origin}/version`, {
      dispatcher: pool().agent,
      signal: AbortSignal.timeout(10_000),
    });
    await res.arrayBuffer(); // the connection is only free again once the body is read
  } catch {
    // Best effort: the next real call opens a connection itself, as it would anyway.
  }
}

/** Start the process's one keep-warm timer. Unref'd, so it never holds a script open. */
function keepWarm(url: string): void {
  const p = pool();
  if (p.warming) return;
  p.warming = true;
  const { origin } = new URL(url);
  setInterval(() => {
    for (let i = 0; i < CONVEX_WARM_CONNECTIONS; i++) void touchConnection(origin);
  }, CONVEX_WARM_INTERVAL_MS).unref();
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
  keepWarm(String(input));
  const send = () =>
    undiciFetch(input as string, { ...(init as object), dispatcher: pool().agent }) as unknown as Promise<Response>;
  try {
    return await send();
  } catch (error) {
    if (!String(input).endsWith("/api/query") || !isDroppedConnection(error)) throw error;
    return await send();
  }
};
