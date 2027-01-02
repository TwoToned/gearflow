import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ActorContext } from "./actor-context";

// ApiKey lookup + org kill-switch are Convex now, ONE query
// (`apiKeys.authLookupByTokenHash` → `{ key, apiKillSwitchAt }`); org existence +
// acting-user name stay on Postgres. The two mocks below stand in for the two
// halves that query reads, and every `{ tokenHash }` query counts as one round trip.
const getByTokenHash = vi.fn();
const getOrgSettings = vi.fn();
const touchLastUsed = vi.fn();
const convexQueries = vi.fn();
vi.mock("@/lib/convex-client", () => ({
  getConvexClient: vi.fn(async () => ({
    query: async (_ref: unknown, args: Record<string, unknown>) => {
      convexQueries(args);
      if (args && "tokenHash" in args) {
        const key = await getByTokenHash(args);
        if (!key) return null;
        const settings = await getOrgSettings({ organizationId: key.organizationId });
        return { key, apiKillSwitchAt: settings?.apiKillSwitchAt ?? null };
      }
      return undefined;
    },
    mutation: (_ref: unknown, args: unknown, options: unknown) => {
      touchLastUsed(args, options);
      return Promise.resolve();
    },
  })),
}));
const orgFindUnique = vi.fn();
const userFindUnique = vi.fn();
vi.mock("@/lib/prisma", () => ({
  prisma: {
    organization: { findUnique: (...a: unknown[]) => orgFindUnique(...a) },
    user: { findUnique: (...a: unknown[]) => userFindUnique(...a) },
  },
}));

import {
  hashApiKey,
  generateApiKey,
  parseScopes,
  hasScope,
  requireApiScope,
  getApiKeyActorContext,
  ApiKeyAuthError,
  isScopeGranted,
  assertScopesWithinActor,
} from "@/lib/api-key";
import { clearApiKeyActorCache, API_KEY_ACTOR_TTL_MS } from "@/lib/api-key-actor-cache";
import {
  clearApiKeyLookupCache,
  invalidateApiKeyLookupsForKey,
  invalidateApiKeyLookupsForOrg,
  API_KEY_LOOKUP_TTL_MS,
} from "@/lib/api-key-lookup-cache";

// A Convex-shaped apiKey doc (epoch-ms dates; org/user resolved separately).
function keyRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "key_1",
    organizationId: "org_1",
    actingUserId: "user_1",
    isActive: true,
    revokedAt: undefined,
    expiresAt: undefined,
    scopes: '["assets:read","project:manage_line_items"]',
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  clearApiKeyActorCache();
  clearApiKeyLookupCache();
  orgFindUnique.mockResolvedValue({ id: "org_1" });
  getOrgSettings.mockResolvedValue({ apiKillSwitchAt: undefined });
  userFindUnique.mockResolvedValue({ name: "Ada" });
});

describe("hashApiKey / generateApiKey", () => {
  it("hashes deterministically and never returns the raw token in the hash", () => {
    expect(hashApiKey("gf_live_abc")).toBe(hashApiKey("gf_live_abc"));
    expect(hashApiKey("gf_live_abc")).not.toContain("gf_live_abc");
    expect(hashApiKey("gf_live_abc")).toHaveLength(64); // sha256 hex
  });

  it("generates a key whose prefix is a real substring and whose hash matches", () => {
    const { raw, prefix, tokenHash } = generateApiKey();
    expect(raw.startsWith(prefix)).toBe(true);
    expect(raw.startsWith("gf_live_")).toBe(true);
    expect(tokenHash).toBe(hashApiKey(raw));
    // Two keys never collide.
    expect(generateApiKey().raw).not.toBe(raw);
  });
});

describe("parseScopes / hasScope", () => {
  it("parses valid JSON arrays and tolerates garbage", () => {
    expect(parseScopes('["a:read","b:write"]')).toEqual(["a:read", "b:write"]);
    expect(parseScopes("not json")).toEqual([]);
    expect(parseScopes('{"a":1}')).toEqual([]);
    expect(parseScopes('["ok", 5, null]')).toEqual(["ok"]);
  });

  it("matches exact, resource-wildcard, and global-wildcard scopes", () => {
    expect(hasScope(["project:manage_line_items"], "project", "manage_line_items")).toBe(true);
    expect(hasScope(["project:*"], "project", "reserve")).toBe(true);
    expect(hasScope(["*"], "anything", "goes")).toBe(true);
    expect(hasScope(["assets:read"], "project", "manage_line_items")).toBe(false);
    expect(hasScope([], "project", "read")).toBe(false);
  });
});

describe("requireApiScope — the key-scope half of the intersection", () => {
  const apiActor: ActorContext = {
    organizationId: "org_1",
    userId: "user_1",
    userName: "Ada",
    actorType: "apiKey",
    apiKeyId: "key_1",
    scopes: ["project:manage_line_items"],
  };

  it("passes when the key carries the scope", () => {
    expect(() => requireApiScope(apiActor, "project", "manage_line_items")).not.toThrow();
  });

  it("throws MISSING_SCOPE naming the exact scope when the key lacks it", () => {
    try {
      requireApiScope(apiActor, "warehouse", "check_out");
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(ApiKeyAuthError);
      expect((e as ApiKeyAuthError).code).toBe("MISSING_SCOPE");
      expect((e as ApiKeyAuthError).requiredScope).toBe("warehouse:check_out");
    }
  });

  it("never restricts a session actor (sessions carry full user RBAC)", () => {
    const sessionActor: ActorContext = {
      organizationId: "org_1",
      userId: "user_1",
      userName: "Ada",
      actorType: "session",
    };
    expect(() => requireApiScope(sessionActor, "warehouse", "check_out")).not.toThrow();
  });
});

describe("getApiKeyActorContext — validation + resolution", () => {
  it("resolves a valid key to an apiKey ActorContext with its scopes", async () => {
    getByTokenHash.mockResolvedValue(keyRow());

    const actor = await getApiKeyActorContext("gf_live_whatever");

    expect(actor).toEqual({
      organizationId: "org_1",
      userId: "user_1",
      userName: "Ada",
      actorType: "apiKey",
      apiKeyId: "key_1",
      scopes: ["assets:read", "project:manage_line_items"],
    });
    // Looked up by hash, not raw token.
    expect(getByTokenHash).toHaveBeenCalledWith({ tokenHash: hashApiKey("gf_live_whatever") });
  });

  it("rejects an unknown key (INVALID_KEY)", async () => {
    getByTokenHash.mockResolvedValue(null);
    await expect(getApiKeyActorContext("nope")).rejects.toMatchObject({ code: "INVALID_KEY" });
  });

  it("rejects an inactive or revoked key (KEY_INACTIVE)", async () => {
    getByTokenHash.mockResolvedValue(keyRow({ revokedAt: Date.now() }));
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "KEY_INACTIVE" });

    getByTokenHash.mockResolvedValue(keyRow({ isActive: false }));
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "KEY_INACTIVE" });
  });

  it("rejects an expired key — including a non-finite stored expiry (KEY_EXPIRED)", async () => {
    getByTokenHash.mockResolvedValue(keyRow({ expiresAt: Date.now() - 1000 }));
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "KEY_EXPIRED" });

    // Fail closed: a garbage (NaN) stored expiry must reject, not read as "no expiry".
    getByTokenHash.mockResolvedValue(keyRow({ expiresAt: NaN }));
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "KEY_EXPIRED" });
  });

  it("rejects every key when the org kill switch is set (ORG_KILL_SWITCH)", async () => {
    getByTokenHash.mockResolvedValue(keyRow());
    getOrgSettings.mockResolvedValue({ apiKillSwitchAt: Date.now() });
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "ORG_KILL_SWITCH" });
  });

  it("rejects every key when the org is archived (ORG_ARCHIVED, #1075 A5)", async () => {
    // Third of three archived-org guards — the agent/API-key path mints its
    // own token independent of the Better Auth session, so archiving must be
    // checked here too, not just at the session chokepoints.
    getByTokenHash.mockResolvedValue(keyRow());
    orgFindUnique.mockResolvedValue({ id: "org_1", archivedAt: new Date() });
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "ORG_ARCHIVED" });
  });

  it("fails closed when the key's org no longer exists (INVALID_KEY)", async () => {
    getByTokenHash.mockResolvedValue(keyRow());
    orgFindUnique.mockResolvedValue(null);
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "INVALID_KEY" });
  });

  it("fails closed when the acting user no longer exists (KEY_INACTIVE)", async () => {
    getByTokenHash.mockResolvedValue(keyRow());
    userFindUnique.mockResolvedValue(null);
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "KEY_INACTIVE" });
  });

  it("reads the key and the kill switch in ONE Convex round trip", async () => {
    getByTokenHash.mockResolvedValue(keyRow());
    await getApiKeyActorContext("x");
    expect(convexQueries).toHaveBeenCalledTimes(1);
  });

  it("reuses a passing org/user answer and key lookup within the TTL", async () => {
    getByTokenHash.mockResolvedValue(keyRow());
    await getApiKeyActorContext("x");
    await getApiKeyActorContext("x");
    expect(orgFindUnique).toHaveBeenCalledTimes(1);
    expect(userFindUnique).toHaveBeenCalledTimes(1);
    expect(getByTokenHash).toHaveBeenCalledTimes(1);
  });

  it("shares one Convex round trip between concurrent calls for the same token", async () => {
    getByTokenHash.mockResolvedValue(keyRow());
    await Promise.all([getApiKeyActorContext("x"), getApiKeyActorContext("x"), getApiKeyActorContext("x")]);
    expect(getByTokenHash).toHaveBeenCalledTimes(1);
  });

  it("re-reads the key once the lookup TTL has passed", async () => {
    vi.useFakeTimers();
    try {
      getByTokenHash.mockResolvedValue(keyRow());
      await getApiKeyActorContext("x");
      vi.advanceTimersByTime(API_KEY_LOOKUP_TTL_MS + 1);
      await getApiKeyActorContext("x");
      expect(getByTokenHash).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lands a revoke on the very next call once the key's lookups are invalidated", async () => {
    getByTokenHash.mockResolvedValue(keyRow());
    await getApiKeyActorContext("x");
    getByTokenHash.mockResolvedValue(keyRow({ revokedAt: Date.now() }));
    invalidateApiKeyLookupsForKey("key_1");
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "KEY_INACTIVE" });
  });

  it("lands the kill switch on the very next call once the org's lookups are invalidated", async () => {
    getByTokenHash.mockResolvedValue(keyRow());
    await getApiKeyActorContext("x");
    getOrgSettings.mockResolvedValue({ apiKillSwitchAt: Date.now() });
    invalidateApiKeyLookupsForOrg("org_1");
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "ORG_KILL_SWITCH" });
  });

  it("leaves other orgs' cached lookups alone on an org invalidation", async () => {
    getByTokenHash.mockResolvedValue(keyRow());
    await getApiKeyActorContext("x");
    invalidateApiKeyLookupsForOrg("org_other");
    await getApiKeyActorContext("x");
    expect(getByTokenHash).toHaveBeenCalledTimes(1);
  });

  it("never caches a failing lookup: a revoked key or a kill switch fails on every call", async () => {
    getByTokenHash.mockResolvedValue(keyRow({ isActive: false }));
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "KEY_INACTIVE" });
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "KEY_INACTIVE" });
    expect(getByTokenHash).toHaveBeenCalledTimes(2);

    getByTokenHash.mockResolvedValue(keyRow());
    getOrgSettings.mockResolvedValue({ apiKillSwitchAt: Date.now() });
    await expect(getApiKeyActorContext("y")).rejects.toMatchObject({ code: "ORG_KILL_SWITCH" });
    await expect(getApiKeyActorContext("y")).rejects.toMatchObject({ code: "ORG_KILL_SWITCH" });
    expect(getByTokenHash).toHaveBeenCalledTimes(4);
  });

  it("does not store a lookup that was in flight when an invalidation landed", async () => {
    let release!: (row: unknown) => void;
    getByTokenHash.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    const first = getApiKeyActorContext("x");
    await vi.waitFor(() => expect(getByTokenHash).toHaveBeenCalledTimes(1));
    invalidateApiKeyLookupsForKey("key_1");
    release(keyRow());
    await first;
    getByTokenHash.mockResolvedValue(keyRow({ revokedAt: Date.now() }));
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "KEY_INACTIVE" });
  });

  it("re-checks expiry on every call, cached or not", async () => {
    vi.useFakeTimers();
    try {
      getByTokenHash.mockResolvedValue(keyRow({ expiresAt: Date.now() + 5_000 }));
      await getApiKeyActorContext("x");
      vi.advanceTimersByTime(6_000);
      await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "KEY_EXPIRED" });
      expect(getByTokenHash).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("re-reads org/user once the TTL has passed", async () => {
    vi.useFakeTimers();
    try {
      getByTokenHash.mockResolvedValue(keyRow());
      await getApiKeyActorContext("x");
      vi.advanceTimersByTime(API_KEY_ACTOR_TTL_MS + 1);
      await getApiKeyActorContext("x");
      expect(orgFindUnique).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never caches a failing answer: an archived org fails on every call", async () => {
    getByTokenHash.mockResolvedValue(keyRow());
    orgFindUnique.mockResolvedValue({ id: "org_1", archivedAt: new Date() });
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "ORG_ARCHIVED" });
    await expect(getApiKeyActorContext("x")).rejects.toMatchObject({ code: "ORG_ARCHIVED" });
    expect(orgFindUnique).toHaveBeenCalledTimes(2);
  });

  it("stamps lastUsedAt only when the stored stamp is a minute old or absent", async () => {
    getByTokenHash.mockResolvedValue(keyRow({ lastUsedAt: undefined }));
    await getApiKeyActorContext("a");
    expect(touchLastUsed).toHaveBeenCalledTimes(1);

    getByTokenHash.mockResolvedValue(keyRow({ lastUsedAt: Date.now() - 5_000 }));
    await getApiKeyActorContext("b");
    expect(touchLastUsed).toHaveBeenCalledTimes(1);

    getByTokenHash.mockResolvedValue(keyRow({ lastUsedAt: Date.now() - 61_000 }));
    await getApiKeyActorContext("c");
    expect(touchLastUsed).toHaveBeenCalledTimes(2);
  });

  it("does not stamp lastUsedAt again from a cached lookup it already stamped", async () => {
    getByTokenHash.mockResolvedValue(keyRow({ lastUsedAt: undefined }));
    await getApiKeyActorContext("x");
    await getApiKeyActorContext("x");
    await getApiKeyActorContext("x");
    expect(touchLastUsed).toHaveBeenCalledTimes(1);
  });

  it("stamps lastUsedAt once for a burst of concurrent calls on one key", async () => {
    getByTokenHash.mockResolvedValue(keyRow({ lastUsedAt: undefined }));
    await Promise.all(Array.from({ length: 20 }, () => getApiKeyActorContext("burst")));
    expect(touchLastUsed).toHaveBeenCalledTimes(1);
  });

  it("stamps outside the shared client's one-at-a-time mutation queue", async () => {
    getByTokenHash.mockResolvedValue(keyRow({ lastUsedAt: undefined }));
    await getApiKeyActorContext("q");
    expect(touchLastUsed).toHaveBeenCalledWith({ id: expect.any(String) }, { skipQueue: true });
  });
});

describe("isScopeGranted", () => {
  it("grants anything to a `*` holder", () => {
    expect(isScopeGranted(["*"], "*")).toBe(true);
    expect(isScopeGranted(["*"], "project:delete")).toBe(true);
    expect(isScopeGranted(["*"], "asset:*")).toBe(true);
  });

  it("refuses to let a non-`*` holder grant `*`", () => {
    expect(isScopeGranted(["project:*", "asset:*"], "*")).toBe(false);
  });

  it("grants a resource wildcard only to a holder of that wildcard", () => {
    expect(isScopeGranted(["asset:*"], "asset:*")).toBe(true);
    expect(isScopeGranted(["asset:*"], "asset:delete")).toBe(true);
    expect(isScopeGranted(["asset:read"], "asset:*")).toBe(false);
  });

  it("grants an exact scope", () => {
    expect(isScopeGranted(["project:read"], "project:read")).toBe(true);
    expect(isScopeGranted(["project:read"], "project:delete")).toBe(false);
  });

  it("never grants a malformed scope", () => {
    expect(isScopeGranted(["project:read"], "project")).toBe(false);
    expect(isScopeGranted(["project:read"], "a:b:c")).toBe(false);
    expect(isScopeGranted(["project:read"], "")).toBe(false);
  });
});

describe("assertScopesWithinActor — key-minting privilege escalation", () => {
  const key = (scopes: string[]): ActorContext => ({
    organizationId: "org_1",
    userId: "u1",
    userName: "Agent",
    actorType: "apiKey",
    apiKeyId: "k1",
    scopes,
  });

  it("blocks the escalation: orgSettings:update alone cannot mint a `*` key", () => {
    expect(() => assertScopesWithinActor(key(["orgSettings:update"]), ["*"])).toThrowError(
      expect.objectContaining({ code: "MISSING_SCOPE", requiredScope: "*" }),
    );
  });

  it("blocks minting any scope the creating key lacks", () => {
    expect(() =>
      assertScopesWithinActor(key(["orgSettings:update", "project:read"]), [
        "project:read",
        "project:delete",
      ]),
    ).toThrowError(expect.objectContaining({ code: "MISSING_SCOPE", requiredScope: "project:delete" }));
  });

  it("allows minting a key with the same or narrower scopes", () => {
    expect(() =>
      assertScopesWithinActor(key(["orgSettings:update", "asset:*"]), ["asset:read"]),
    ).not.toThrow();
    expect(() => assertScopesWithinActor(key(["*"]), ["*", "project:delete"])).not.toThrow();
    expect(() => assertScopesWithinActor(key(["project:read"]), [])).not.toThrow();
  });

  it("does not constrain a human session (its role is the authority)", () => {
    const session: ActorContext = {
      organizationId: "org_1",
      userId: "u1",
      userName: "Ada",
      actorType: "session",
    };
    expect(() => assertScopesWithinActor(session, ["*"])).not.toThrow();
  });
});
