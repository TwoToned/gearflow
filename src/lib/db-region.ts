/**
 * Where does `DATABASE_URL` point? Returns a provider + region LABEL parsed from
 * the host name only (never credentials, database name or the full host), so it
 * can ride on telemetry (`auth_cache` events) and settle "is Postgres in SYD1?"
 * from production data instead of from a dashboard nobody can see.
 *
 * The app and Convex both run in Sydney (DigitalOcean SYD1 / Convex
 * ap-southeast-2), so a region outside Sydney is a cross-region hop on every
 * query. Neon, Supabase and DigitalOcean managed Postgres all put the region in
 * the host name.
 */
export type DbRegion = {
  provider: "neon" | "supabase" | "digitalocean" | "aws-rds" | "local" | "unknown";
  /** Region slug as the provider spells it (`ap-southeast-2`, `syd1`), or `unknown`. */
  region: string;
  /** True when the region is Sydney (or the DB is on the same host); null when unknown. */
  sydney: boolean | null;
};

const SYDNEY = new Set(["ap-southeast-2", "syd1"]);

/** Managed providers that put the region in the host name: suffix + region pattern. */
const PROVIDERS: { provider: DbRegion["provider"]; suffixes: string[]; region: RegExp }[] = [
  // ep-xxx[-pooler].<region>.aws.neon.tech
  { provider: "neon", suffixes: [".neon.tech"], region: /^[^.]+\.([a-z]{2}-[a-z]+-\d)\.aws\.neon\.tech$/ },
  // aws-0-<region>.pooler.supabase.com (db.<ref>.supabase.co has no region)
  { provider: "supabase", suffixes: [".supabase.com", ".supabase.co"], region: /aws-\d+-([a-z]{2}-[a-z]+-\d)\./ },
  // db-postgresql-<region>-NNNNN-do-user-….db.ondigitalocean.com
  { provider: "digitalocean", suffixes: [".ondigitalocean.com"], region: /^[a-z-]*?-([a-z]{3}\d)-\d+/ },
  // <id>.<hash>.<region>.rds.amazonaws.com
  { provider: "aws-rds", suffixes: [".rds.amazonaws.com"], region: /\.([a-z]{2}-[a-z]+-\d)\.rds\.amazonaws\.com$/ },
];

const UNKNOWN: DbRegion = { provider: "unknown", region: "unknown", sydney: null };

function hostOf(url: string | undefined | null): string {
  try {
    return new URL(url ?? "").hostname.toLowerCase();
  } catch {
    return "";
  }
}

function isLocalHost(host: string): boolean {
  // Same machine or a docker-network service name: no network hop to speak of.
  return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host) || !host.includes(".");
}

export function dbRegionFromUrl(url: string | undefined | null): DbRegion {
  const host = hostOf(url);
  if (!host) return UNKNOWN;
  if (isLocalHost(host)) return { provider: "local", region: "local", sydney: true };
  const known = PROVIDERS.find((p) => p.suffixes.some((s) => host.endsWith(s)));
  // A bare IP is a droplet / VPC address: not a managed region we can read.
  if (!known) return UNKNOWN;
  const region = host.match(known.region)?.[1];
  return { provider: known.provider, region: region ?? "unknown", sydney: region ? SYDNEY.has(region) : null };
}
