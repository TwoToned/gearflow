import { createHash, randomBytes } from "crypto";
import { getConvexClient } from "./convex-client";
import { loadKeyOrgAndUser, shouldTouchLastUsed } from "./api-key-actor-cache";
import { loadApiKeyLookup } from "./api-key-lookup-cache";
import { api } from "../../convex/_generated/api";
import { hasScope, isScopeGranted, parseScopes } from "../../convex/lib/scopes";
import type { ActorContext } from "./actor-types";

// The scope grant algebra lives in `convex/lib/scopes.ts` — ONE implementation
// shared with the Convex-side `requireAgentScope` guard, which is the load-bearing
// check (it runs inside the mutation transaction, so it can't be bypassed by
// calling Convex directly). Re-exported here so existing `@/lib/api-key` importers
// don't move; do NOT re-declare these (R-3.1, same cross-boundary pattern as
// `permissionsCore`).
export { hasScope, isScopeGranted, parseScopes };

/**
 * API-key auth for the agent-accessible API + MCP layer.
 *
 * A key is an org-scoped bearer secret that acts on behalf of a user. We store
 * ONLY the SHA-256 hash (never the raw secret) plus a non-secret display prefix.
 * Resolving a key yields an {@link ActorContext} with `actorType: "apiKey"`, which
 * then flows through the exact same RBAC path as a UI session
 * (`resolvePermissionForActor`). Effective permission is the intersection of the
 * key's `scopes` (checked via {@link requireApiScope}) and the acting user's live
 * RBAC (checked via `requirePermission`).
 *
 * See docs/designs/api-mcp-agent-access.md.
 */

const KEY_PREFIX = "gf_live_";

/** Stable machine-readable reasons an API key can be rejected (mapped to the API error envelope). */
export type ApiKeyRejectionCode =
  | "INVALID_KEY"
  | "KEY_INACTIVE"
  | "KEY_EXPIRED"
  | "ORG_KILL_SWITCH"
  | "ORG_ARCHIVED"
  | "MISSING_SCOPE";

export class ApiKeyAuthError extends Error {
  constructor(
    public readonly code: ApiKeyRejectionCode,
    message: string,
    /** For MISSING_SCOPE: the exact scope string the caller lacked. */
    public readonly requiredScope?: string,
  ) {
    super(message);
    this.name = "ApiKeyAuthError";
  }
}

/**
 * SHA-256 hex of a raw key — the only representation we persist or look up by.
 *
 * Deliberately a fast digest, not a slow password KDF (bcrypt/argon2/scrypt): `rawToken`
 * is always `generateApiKey()`'s 192-bit CSPRNG secret, never a human-chosen password, so
 * there's no low-entropy guess space for a slow hash to protect against — a fast digest is
 * the standard pattern for high-entropy API-key lookup (same approach as GitHub/Stripe/AWS
 * keys). Do not "fix" this by switching to a slow KDF; that only adds latency to every
 * API-key-authenticated request. CodeQL js/insufficient-password-hash flags this because it
 * pattern-matches "hash of a generated credential" generically — see alert #2 dismissal.
 */
export function hashApiKey(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

/**
 * Mint a new secret. Returns the raw token (shown to the user ONCE), the
 * non-secret display `prefix`, and the `tokenHash` to persist. The full raw token
 * is `prefix` + a random secret so the prefix is a genuine substring of the key.
 */
export function generateApiKey(): {
  raw: string;
  prefix: string;
  tokenHash: string;
} {
  const secret = randomBytes(24).toString("hex");
  const raw = `${KEY_PREFIX}${secret}`;
  // Display prefix: scheme + first 6 chars of the secret, e.g. "gf_live_ab12cd".
  const prefix = `${KEY_PREFIX}${secret.slice(0, 6)}`;
  return { raw, prefix, tokenHash: hashApiKey(raw) };
}

/**
 * Enforce the KEY-SCOPE half of the intersection. Throws `ApiKeyAuthError` with
 * `MISSING_SCOPE` if the key's scopes don't cover `resource:action`. The RBAC half
 * (does the acting user's role allow it) is enforced separately by
 * `requirePermission(resource, action, actor)`.
 */
export function requireApiScope(
  actor: ActorContext,
  resource: string,
  action: string,
): void {
  if (actor.actorType !== "apiKey") return; // sessions carry full user RBAC, unscoped
  const scopes = actor.scopes ?? [];
  if (!hasScope(scopes, resource, action)) {
    throw new ApiKeyAuthError(
      "MISSING_SCOPE",
      `This API key is missing the '${resource}:${action}' scope.`,
      `${resource}:${action}`,
    );
  }
}

/**
 * Prevent privilege escalation through key minting: a key may never create a key
 * with scopes broader than its own.
 *
 * `orgSettings:update` is what guards `createApiKey`, so without this an agent
 * holding that one scope could mint itself a `*` key and escape every other limit
 * its operator set. Sessions are exempt — a human with the RBAC permission is
 * already bounded by their role, which is the intended authority.
 */
export function assertScopesWithinActor(
  actor: ActorContext,
  requestedScopes: readonly string[],
): void {
  if (actor.actorType !== "apiKey") return;
  const granting = actor.scopes ?? [];
  const excessive = requestedScopes.filter((s) => !isScopeGranted(granting, s));
  if (excessive.length) {
    throw new ApiKeyAuthError(
      "MISSING_SCOPE",
      `An API key cannot create a key with scopes it does not hold: ${excessive.join(", ")}.`,
      excessive[0],
    );
  }
}

/**
 * Resolve a raw bearer token to an {@link ActorContext}, or throw
 * `ApiKeyAuthError`. Validates, in order: key exists, active + not revoked, not
 * expired, and the org's kill switch is off. Best-effort updates `lastUsedAt`.
 *
 * Membership/role of the acting user is NOT checked here — that is the RBAC
 * layer's job (`requirePermission`), which runs on every guarded operation and
 * reflects the user's LIVE role. So a demoted/deactivated user is narrowed
 * immediately, without needing to touch the key.
 */
export async function getApiKeyActorContext(
  rawToken: string,
): Promise<ActorContext> {
  const tokenHash = hashApiKey(rawToken);

  // ONE Convex round trip: the key (by_tokenHash — the token IS the credential)
  // plus its org's API kill switch. A passing answer is reused for 30 s and
  // dropped the moment a revoke, rotate or kill switch lands
  // (api-key-lookup-cache.ts); the checks below still run on every call.
  const convex = await getConvexClient();
  const lookup = await loadApiKeyLookup(tokenHash, () =>
    convex.query(api.apiKeys.authLookupByTokenHash, { tokenHash }),
  );
  const key = lookup?.key;

  if (!key) {
    throw new ApiKeyAuthError("INVALID_KEY", "Invalid API key.");
  }
  if (!key.isActive || key.revokedAt) {
    throw new ApiKeyAuthError("KEY_INACTIVE", "This API key has been revoked.");
  }
  // A present `expiresAt` must be finite and in the future. A non-finite stored value
  // (NaN/Infinity) is treated as expired — fail closed, never "no expiry". Absent
  // (`undefined`) means no expiry.
  if (key.expiresAt != null) {
    if (!Number.isFinite(key.expiresAt) || key.expiresAt <= Date.now()) {
      throw new ApiKeyAuthError("KEY_EXPIRED", "This API key has expired.");
    }
  }
  if (lookup.apiKillSwitchAt) {
    throw new ApiKeyAuthError(
      "ORG_KILL_SWITCH",
      "API access is disabled for this organization.",
    );
  }

  // Org existence + acting-user name stay on Postgres (Better-Auth `organization`
  // / `user`, which remain), served through a short positive-only cache
  // (api-key-actor-cache.ts): a miss, a missing row or an archived org is always
  // a live read.
  const { org, actingUser } = await loadKeyOrgAndUser(key.organizationId, key.actingUserId);
  // FAIL CLOSED: the old Postgres FK cascade auto-deleted a key when its org or acting
  // user was deleted. Convex has no cascade, so a key can outlive them — reject rather
  // than authenticate a phantom actor against a missing org/user.
  if (!org) {
    throw new ApiKeyAuthError("INVALID_KEY", "Invalid API key.");
  }
  // Third of three archived-org guards (#1075, A5 — the other two are
  // resolveActiveOrganizationId and definePayload). The agent/API-key path
  // mints its own token independent of the Better Auth session, so it needs
  // its own check.
  if (org.archivedAt) {
    throw new ApiKeyAuthError(
      "ORG_ARCHIVED",
      "This organization has been archived.",
    );
  }
  if (!actingUser) {
    throw new ApiKeyAuthError(
      "KEY_INACTIVE",
      "This API key's acting user no longer exists.",
    );
  }

  // Best-effort last-used stamp for observability. Never block or fail auth on it.
  // Throttled: a write per call re-invalidated this very key row's cached read in
  // Convex and queued a mutation (p50 1.3 s) on every API/MCP request.
  const now = Date.now();
  if (shouldTouchLastUsed(key.lastUsedAt, now)) {
    // `key` is the one object the cache and every concurrent caller share, so
    // stamping it here means a burst on one key writes once, not once per call.
    key.lastUsedAt = now;
    // Not queued: the shared client runs queued mutations one at a time, so this
    // would hold up every other write the app is making.
    convex.mutation(api.apiKeys.touchLastUsed, { id: key.id }, { skipQueue: true }).catch(() => {});
  }

  return {
    organizationId: key.organizationId,
    userId: key.actingUserId,
    userName: actingUser.name || "API key",
    actorType: "apiKey",
    apiKeyId: key.id,
    scopes: parseScopes(key.scopes ?? "[]"),
  };
}
