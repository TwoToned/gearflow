/**
 * Runtime database URL hardening.
 *
 * The bare `DATABASE_URL` runs on Prisma defaults: a tiny connection pool
 * (cpus * 2 + 1) and — critically — NO `statement_timeout`, so a single slow
 * query can hold a pooled connection indefinitely. Under that shape one
 * pathological query plan saturates the pool and stalls the WHOLE app until it
 * clears (observed in prod as intermittent ~1-minute, app-wide freezes after a
 * bulk backfill left the planner on stale statistics).
 *
 * `buildRuntimeDatabaseUrl` layers safe, env-overridable connection params onto
 * the URL the app's PrismaClient connects with:
 *   - statement_timeout  — server-side cap so no query holds a connection
 *                          hostage; bounds the blast radius of a bad plan to a
 *                          single request instead of the whole pool.
 *   - pool_timeout       — a request waiting for a free connection fails fast
 *                          instead of piling up behind a slow one.
 *   - connection_limit   — only applied when explicitly configured; otherwise
 *                          Prisma's cpu-based default stands (right for the box).
 *
 * Anything already present in the env URL WINS — the operator can always
 * override per-environment. This is applied ONLY to the app's runtime client,
 * NOT to `prisma migrate` (which reads the raw env var via the CLI), so heavy
 * backfill migrations are never killed by the timeout.
 */

export interface RuntimeDbOptions {
  /** Per-query server-side timeout in ms. 0 / undefined disables (not recommended). */
  statementTimeoutMs?: number;
  /** Seconds a checkout waits for a free pooled connection before erroring. */
  poolTimeoutS?: number;
  /** Max pooled connections. Undefined leaves Prisma's cpu-based default. */
  connectionLimit?: number;
}

export function buildRuntimeDatabaseUrl(raw: string, opts: RuntimeDbOptions): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // Not a parseable URL (e.g. a libpq keyword/value string) — leave untouched
    // rather than risk corrupting an exotic connection string.
    return raw;
  }

  const sp = url.searchParams;

  if (opts.connectionLimit != null && !sp.has("connection_limit")) {
    sp.set("connection_limit", String(opts.connectionLimit));
  }

  if (opts.poolTimeoutS != null && !sp.has("pool_timeout")) {
    sp.set("pool_timeout", String(opts.poolTimeoutS));
  }

  if (opts.statementTimeoutMs != null && opts.statementTimeoutMs > 0) {
    // libpq `options` is a space-separated list of `-c key=val`. Append our
    // setting only if the operator hasn't already specified a statement_timeout.
    const existing = sp.get("options") ?? "";
    if (!/statement_timeout/i.test(existing)) {
      const addition = `-c statement_timeout=${opts.statementTimeoutMs}`;
      sp.set("options", existing ? `${existing} ${addition}` : addition);
    }
  }

  url.search = sp.toString();
  return url.toString();
}

/** Keep an idle pooled connection this long before closing it (pg's own default is 10 s). */
const POOL_IDLE_TIMEOUT_MS = 5 * 60_000;

/**
 * The node-postgres `Pool` config the app's Prisma adapter connects with.
 *
 * Prisma 7 runs through `@prisma/adapter-pg`, which hands the connection string
 * to `pg.Pool`. `connection_limit` / `pool_timeout` are Prisma-engine URL params
 * that node-postgres does NOT read, so on their own they are silently ignored
 * (the pool ran on pg's defaults: 10 connections, wait forever for one, and drop
 * a connection after 10 s idle). This lifts them off the URL into the pg options
 * that mean the same thing (`max`, `connectionTimeoutMillis`); an operator's
 * value in the URL still wins over the env default.
 *
 * `idleTimeoutMillis` is raised from pg's 10 s so a quiet app does not pay a new
 * TCP + TLS + auth handshake on the first query after every short lull, and
 * `keepAlive` stops a NAT or managed-database proxy from dropping those warm
 * connections silently. `statement_timeout` stays in the URL's `options` param,
 * which pg does send.
 */
export function buildPgPoolConfig(raw: string, opts: RuntimeDbOptions): {
  connectionString: string;
  max?: number;
  connectionTimeoutMillis?: number;
  idleTimeoutMillis: number;
  keepAlive: true;
} {
  const hardened = buildRuntimeDatabaseUrl(raw, opts);
  const base = { idleTimeoutMillis: POOL_IDLE_TIMEOUT_MS, keepAlive: true as const };
  let url: URL;
  try {
    url = new URL(hardened);
  } catch {
    return { connectionString: hardened, ...base };
  }
  const sp = url.searchParams;
  const limit = Number(sp.get("connection_limit"));
  const waitS = sp.has("pool_timeout") ? Number(sp.get("pool_timeout")) : NaN;
  sp.delete("connection_limit");
  sp.delete("pool_timeout");
  url.search = sp.toString();
  return {
    connectionString: url.toString(),
    ...base,
    ...(Number.isInteger(limit) && limit > 0 ? { max: limit } : {}),
    // pool_timeout=0 means "no limit" for Prisma, and 0 means the same to pg.
    ...(Number.isFinite(waitS) && waitS >= 0 ? { connectionTimeoutMillis: waitS * 1000 } : {}),
  };
}
