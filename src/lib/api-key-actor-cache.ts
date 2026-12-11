import "server-only";
import { prisma } from "./prisma";

/**
 * Postgres half of API-key auth (`getApiKeyActorContext`): does the key's org
 * still exist (and is it archived), and what is the acting user's name.
 *
 * It ran on every API/MCP call: 726 `Organization.findUnique` + 866
 * `User.findUnique` recorded over the 100 ms slow-query floor in 30 days
 * (PostHog, 2026-12-11). Both rows change on the order of "an org was archived"
 * / "a user was deleted", so a positive answer is reused for
 * {@link API_KEY_ACTOR_TTL_MS}.
 *
 * What stays live, so nothing a revoke relies on is cached:
 * - the key itself (revoked / inactive / expired) and the org kill switch:
 *   Convex `apiKeys.authLookupByTokenHash`, read on every call;
 * - only POSITIVE results are cached: a missing org, an archived org or a
 *   missing user is never stored, so a failing key fails every time;
 * - the acting user's membership and role: `requirePermission` per operation.
 *
 * The cost is bounded staleness on one guard: an org archived after a key was
 * used keeps answering for at most the TTL (the kill switch is the instant
 * stop, and it is not cached).
 */
export const API_KEY_ACTOR_TTL_MS = 30 * 1000;
export const API_KEY_ACTOR_MAX_ENTRIES = 500;

/** Only stamp `lastUsedAt` when the stored stamp is older than this. */
export const LAST_USED_TOUCH_INTERVAL_MS = 60 * 1000;

type OrgRow = { id: string; archivedAt: Date | null };
type UserRow = { name: string | null };

const cache = new Map<string, { org: OrgRow; actingUser: UserRow; at: number }>();

export async function loadKeyOrgAndUser(
  organizationId: string,
  actingUserId: string,
  now: number = Date.now(),
): Promise<{ org: OrgRow | null; actingUser: UserRow | null }> {
  const cacheKey = `${organizationId}\u0000${actingUserId}`;
  const hit = cache.get(cacheKey);
  if (hit && now - hit.at < API_KEY_ACTOR_TTL_MS) {
    return { org: hit.org, actingUser: hit.actingUser };
  }

  const [org, actingUser] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, archivedAt: true },
    }),
    prisma.user.findUnique({
      where: { id: actingUserId },
      select: { name: true },
    }),
  ]);

  cache.delete(cacheKey);
  if (org && !org.archivedAt && actingUser) {
    cache.set(cacheKey, { org, actingUser, at: now });
    while (cache.size > API_KEY_ACTOR_MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }
  return { org, actingUser };
}

export function shouldTouchLastUsed(lastUsedAt: number | undefined | null, now: number): boolean {
  return lastUsedAt == null || now - lastUsedAt >= LAST_USED_TOUCH_INTERVAL_MS;
}

/** Test hook. */
export function clearApiKeyActorCache(): void {
  cache.clear();
}
