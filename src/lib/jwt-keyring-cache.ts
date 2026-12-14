import "server-only";
import type { Jwk } from "better-auth/plugins";
import { prisma } from "@/lib/prisma";
import { createTtlValueCache } from "@/lib/ttl-value-cache";
import { reportAuthCacheLoad } from "@/lib/auth-cache-telemetry";

/**
 * The JWT plugin's keyring (`jwt({ adapter })` in `src/lib/auth.ts`), served
 * from process memory.
 *
 * Better Auth's default keyring is `findMany({ model: "jwks" })` on every
 * signature: every `GET /api/auth/token` (the browser's Convex token), every
 * in-process service token and every agent token. That was 178 recorded
 * `Jwks.findMany` runs at p95 610 ms in 30 days (PostHog, 2026-12-11), on a
 * table that is written once: we set no `rotationInterval`, so the plugin only
 * ever creates a key when none exists.
 *
 * `createJwk` writes through Prisma (the same `jwks` table, so the public JWKS
 * that Convex verifies against is unchanged) and invalidates the cache, so a
 * freshly minted key is visible to the next read in this process. The TTL
 * bounds what another process (a second container during a rolling deploy)
 * could have written.
 */
const JWT_KEYRING_TTL_MS = 5 * 60 * 1000;

type StoredJwk = {
  id: string;
  publicKey: string;
  privateKey: string;
  createdAt: Date;
  expiresAt: Date | null;
  alg: string | null;
  crv: string | null;
};

/** Prisma row → Better Auth `Jwk` (nullable columns become absent fields). */
export function toJwk(row: StoredJwk): Jwk {
  return {
    id: row.id,
    publicKey: row.publicKey,
    privateKey: row.privateKey,
    createdAt: row.createdAt,
    ...(row.expiresAt ? { expiresAt: row.expiresAt } : {}),
    ...(row.alg ? { alg: row.alg as Jwk["alg"] } : {}),
    ...(row.crv ? { crv: row.crv as Jwk["crv"] } : {}),
  };
}

// One cache per PROCESS: both Better Auth instances (`auth`, `convexServiceSigner`)
// and every Next module copy share it (`shareKey`, see ttl-value-cache.ts).
const cache = createTtlValueCache<Jwk[]>({
  ttlMs: JWT_KEYRING_TTL_MS,
  shareKey: "jwt-keyring",
  load: async () => (await prisma.jwks.findMany()).map(toJwk),
  onLoad: reportAuthCacheLoad("jwt_keyring"),
});

export const cachedJwtKeyring = {
  getJwks: (): Promise<Jwk[]> => cache.get(),
  createJwk: async (data: Omit<Jwk, "id">): Promise<Jwk> => {
    const row = await prisma.jwks.create({
      data: {
        publicKey: data.publicKey,
        privateKey: data.privateKey,
        createdAt: data.createdAt,
        expiresAt: data.expiresAt ?? null,
        alg: data.alg ?? null,
        crv: data.crv ?? null,
      },
    });
    cache.invalidate();
    return toJwk(row);
  },
};
