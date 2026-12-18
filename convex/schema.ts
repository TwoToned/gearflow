import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import * as enums from "./lib/validators";

/**
 * RVLT Flow Convex schema — generated from prisma/schema.prisma (Phase 1).
 *
 * 101 tables mirroring the Prisma models (100, +1 `serviceSchedules` — WS6 #945,
 * a Convex-native table with no Prisma equivalent, see below). Conventions:
 *  - The Prisma primary cuid `@id` is PRESERVED as a stored `id: v.string()`
 *    field with a `by_cuid` index — NOT dropped in favour of Convex's `_id`. The
 *    app holds cuids everywhere (URLs, FK strings, server-action args), so every
 *    lookup keys off `id`; Convex's own `_id` stays internal/unused.
 *  - Foreign keys are stored as `v.string()` (the source cuid) during the hybrid
 *    migration — NOT v.id() — so Convex docs interoperate with the existing
 *    Prisma id space and with auth-owned entities (user/organization) that stay
 *    in Better Auth. FK fields drive indexes. (Native v.id() is a post-data-
 *    migration optimization.) See FEATUREDOCS/54.
 *  - DateTime/Decimal -> v.number(); Json -> v.any(); enums -> ./lib/validators.
 *  - Optional iff the Prisma field is nullable, has a default, is a list, or is
 *    @updatedAt (so inserts/migration backfill aren't forced to set them).
 *  - createdAt/updatedAt are kept (optional) to preserve migrated timestamps;
 *    Convex also exposes _creationTime automatically.
 *  - @unique is NOT enforced by Convex indexes — uniqueness is enforced in the
 *    mutations that own each table. The by_<field> index still exists for lookup.
 *
 * DO NOT blindly regenerate. This file has diverged from the generator on purpose:
 * it carries hand-added search indexes and composite indexes the generator never
 * emits, and (Phase C) several Convex tables whose Prisma models have already been
 * stripped. `node scripts/generate-convex-schema.cjs .` currently emits 91 tables
 * against these 98 — running it over this file DELETES live tables. Use it to see
 * what a new Prisma model *would* emit (generate into a scratch dir and diff), then
 * hand-merge that stanza here.
 */
export default defineSchema({
  // Offline scan operation receipts commit in the SAME transaction as fulfillment.
  scanReceipts: defineTable({
    orgId: v.string(), userId: v.string(), projectId: v.string(), operationId: v.string(),
    fingerprint: v.string(), confirmedAt: v.number(),
  }).index("by_orgId_and_userId_and_operationId", ["orgId", "userId", "operationId"]),

  // User
  users: defineTable({
    id: v.string(),
    name: v.string(),
    email: v.string(),
    emailVerified: v.optional(v.boolean()),
    image: v.optional(v.string()),
    role: v.optional(v.string()),
    banned: v.optional(v.boolean()),
    banReason: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    twoFactorEnabled: v.optional(v.boolean()),
  })
    .index("by_cuid", ["id"])
    .index("by_email", ["email"]),

  // Session
  sessions: defineTable({
    id: v.string(),
    expiresAt: v.number(),
    token: v.string(),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    ipAddress: v.optional(v.string()),
    userAgent: v.optional(v.string()),
    userId: v.string(),
    activeOrganizationId: v.optional(v.string()),
  })
    .index("by_cuid", ["id"])
    .index("by_userId", ["userId"])
    .index("by_token", ["token"]),

  // Account
  accounts: defineTable({
    id: v.string(),
    accountId: v.string(),
    providerId: v.string(),
    userId: v.string(),
    accessToken: v.optional(v.string()),
    refreshToken: v.optional(v.string()),
    idToken: v.optional(v.string()),
    accessTokenExpiresAt: v.optional(v.number()),
    refreshTokenExpiresAt: v.optional(v.number()),
    scope: v.optional(v.string()),
    password: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_userId", ["userId"]),

  // Verification
  verifications: defineTable({
    id: v.string(),
    identifier: v.string(),
    value: v.string(),
    expiresAt: v.number(),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"]),

  // Jwks
  jwkses: defineTable({
    id: v.string(),
    publicKey: v.string(),
    createdAt: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"]),

  // Organization
  organizations: defineTable({
    id: v.string(),
    name: v.string(),
    slug: v.string(),
    logo: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    metadata: v.optional(v.string()),
    defaultTaxRate: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_slug", ["slug"]),

  // Member
  members: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    role: v.string(),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_userId", ["userId"])
    // Native-read-layer RBAC: requireOrgPermission resolves a user's role by
    // (org, user) in one indexed lookup.
    .index("by_org_user", ["organizationId", "userId"]),

  // Invitation
  invitations: defineTable({
    id: v.string(),
    organizationId: v.string(),
    email: v.string(),
    role: v.optional(v.string()),
    status: v.string(),
    expiresAt: v.number(),
    inviterId: v.string(),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"]),

  // SsoProvider
  ssoProviders: defineTable({
    id: v.string(),
    issuer: v.string(),
    oidcConfig: v.optional(v.string()),
    samlConfig: v.optional(v.string()),
    userId: v.optional(v.string()),
    providerId: v.string(),
    organizationId: v.optional(v.string()),
    domain: v.string(),
    domainVerified: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_userId", ["userId"])
    .index("by_organizationId", ["organizationId"])
    .index("by_providerId", ["providerId"])
    .index("by_domain", ["domain"]),

  // PendingSSOApproval
  pendingSSOApprovals: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    email: v.string(),
    name: v.optional(v.string()),
    idpGroups: v.optional(v.array(v.string())),
    suggestedRole: v.optional(v.string()),
    providerId: v.string(),
    status: v.optional(enums.SSOApprovalStatus),
    reviewedById: v.optional(v.string()),
    reviewedAt: v.optional(v.number()),
    reviewNote: v.optional(v.string()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_userId", ["userId"])
    .index("by_reviewedById", ["reviewedById"])
    .index("by_organizationId_userId", ["organizationId", "userId"])
    .index("by_organizationId_status", ["organizationId", "status"]),

  // PendingOrgJoinRequest — B2 (#1094): a user's self-serve "ask to join"
  // request against an org whose joinPolicy is DOMAIN_REQUEST. Distinct from
  // PendingSSOApproval above (SSO auto-provisioning enqueues those on login;
  // this one is user-initiated from `/welcome`'s domain-match search) — same
  // PENDING/APPROVED/REJECTED shape, deliberately not sharing the SSO table
  // since the two are unrelated triggers with different admin-review copy.
  pendingOrgJoinRequests: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    email: v.string(),
    name: v.optional(v.string()),
    status: v.optional(v.union(v.literal("PENDING"), v.literal("APPROVED"), v.literal("REJECTED"))),
    reviewedById: v.optional(v.string()),
    reviewedAt: v.optional(v.number()),
    reviewNote: v.optional(v.string()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_userId", ["userId"])
    .index("by_organizationId_userId", ["organizationId", "userId"])
    .index("by_organizationId_status", ["organizationId", "status"]),

  // ApiKey — agent-accessible API/MCP access keys (docs/designs/api-mcp-agent-access.md).
  // `by_tokenHash` is the auth verify path (the token IS the credential, so a global
  // lookup by hash is correct — like by_cuid; the found key carries its own orgId).
  apiKeys: defineTable({
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    prefix: v.string(),
    tokenHash: v.string(),
    scopes: v.optional(v.string()),
    isActive: v.optional(v.boolean()),
    actingUserId: v.string(),
    createdById: v.string(),
    expiresAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
    lastRotatedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    createdAt: v.optional(v.number()),
    // Phase 6 (#1002) additions ↓
    // Decision 6 — force-redact cost/margin regardless of the acting user's role.
    // Enforced today at the one documented curated-financial-read call site
    // (projectCosts.operationalCosts, backing the `get_project_financials` MCP
    // tool); full field-family coverage across every financial read is Phase 4
    // (#1000) scope — see convex/lib/auth.ts `isAgentNoFinancials`.
    noFinancials: v.optional(v.boolean()),
    // Rotation with a grace window (design §14, mirrors webhooks.rotateSecret):
    // the previous secret keeps authenticating until previousTokenHashExpiresAt
    // so a consumer can roll over without a hard cutover.
    previousTokenHash: v.optional(v.string()),
    previousTokenHashExpiresAt: v.optional(v.number()),
    // Phase 7 (#1003) additions ↓ — OAuth 2.1 is a pure auth ADAPTER in front of
    // this same table (docs/designs/api-mcp-reimplementation.md §14 Phase 7): an
    // OAuth-issued access token is just another `apiKeys` row's raw secret, so it
    // flows through getApiKeyActorContext/mintAgentToken completely unchanged.
    // `origin` absent = "manual" (every pre-Phase-7 row; no backfill needed).
    origin: v.optional(v.union(v.literal("manual"), v.literal("oauth"))),
    // The `oauthClients` row this grant was issued to (origin:"oauth" only) —
    // lets the settings UI show which connected app a grant belongs to.
    oauthClientId: v.optional(v.string()),
    // The OAuth refresh token's hash (origin:"oauth" only). Rotated on every
    // successful refresh (single-use, same posture as previousTokenHash's grace
    // window but WITHOUT a grace — a used refresh token is dead immediately,
    // per OAuth 2.1's refresh-token-rotation guidance).
    refreshTokenHash: v.optional(v.string()),
    refreshTokenExpiresAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_tokenHash", ["tokenHash"])
    .index("by_previousTokenHash", ["previousTokenHash"])
    .index("by_actingUserId", ["actingUserId"])
    .index("by_refreshTokenHash", ["refreshTokenHash"]),

  // OAuthClient — a dynamically-registered MCP client (RFC 7591). Same-org-staff
  // only (design §17): there is no per-org scoping on the client row itself —
  // one registered client can be authorized against any org its user consents
  // to — the grant an authorization produces (an `apiKeys` row) is what
  // carries `organizationId`.
  oauthClients: defineTable({
    id: v.string(), // the public client_id
    clientName: v.optional(v.string()),
    // Absent = a public client (PKCE-only, token_endpoint_auth_method "none") —
    // the expected shape for claude.ai/desktop connectors. Present = confidential
    // client; PKCE is STILL required either way (OAuth 2.1, no exceptions).
    clientSecretHash: v.optional(v.string()),
    tokenEndpointAuthMethod: v.union(v.literal("none"), v.literal("client_secret_basic")),
    redirectUris: v.array(v.string()),
    softwareId: v.optional(v.string()),
    softwareVersion: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_cuid", ["id"]),

  // OAuthAuthorizationCode — a short-lived, single-use authorization_code grant
  // (design §14 Phase 7). `codeHash` is the credential (like apiKeys.tokenHash);
  // `usedAt` presence makes redemption single-use even under concurrent replay
  // (the redeeming mutation is one Convex transaction — a second concurrent
  // attempt re-reads post-commit and sees `usedAt` already set).
  oauthAuthorizationCodes: defineTable({
    codeHash: v.string(),
    clientId: v.string(),
    redirectUri: v.string(),
    codeChallenge: v.string(),
    codeChallengeMethod: v.literal("S256"), // OAuth 2.1: "plain" is never accepted
    scopes: v.string(), // JSON string[] — already narrowed to the consenting user's live RBAC
    userId: v.string(), // the consenting user — becomes the grant's actingUserId
    organizationId: v.string(),
    resource: v.optional(v.string()), // RFC 8707 resource indicator, if the client sent one
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_codeHash", ["codeHash"]),

  // ApiIdempotency — the API/MCP write-replay ledger
  // (docs/designs/api-mcp-reimplementation.md §9). Three-step per write:
  // `claim` (insert PENDING) -> run the operation -> `complete` (DONE + result).
  // A replay of a DONE key returns the stored `result` with `replayed: true` — a
  // SUCCESS, not an error; a still-PENDING key returns the retryable
  // `IDEMPOTENT_IN_PROGRESS`; the same key with a different `argsHash` is
  // `IDEMPOTENCY_KEY_REUSED`, never a silent divergent write.
  //
  // This ledger is deliberately NOT atomic with the effect. The real double-write
  // defence is deterministic id derivation — the entity `id` and `auditId` are
  // derived from (idempotencyKey, operation), so a retry after a crash between
  // "run" and "complete" re-derives the same id and the mutation's own by_cuid
  // duplicate guard rejects the second insert even when the ledger is stale.
  // Making it atomic would mean threading an idempotency arg through 223
  // mutations for a guarantee determinism already provides (decision 8).
  //
  // `by_org_key` is the claim/replay lookup; `by_apiKeyId` backs the per-key
  // request log and the Phase-4 `revertAgentWindow` sweep.
  apiIdempotency: defineTable({
    organizationId: v.string(),
    apiKeyId: v.string(),
    key: v.string(),
    operation: v.string(),
    argsHash: v.string(),
    status: v.union(v.literal("PENDING"), v.literal("DONE")),
    result: v.optional(v.any()),
    createdAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .index("by_org_key", ["organizationId", "key"])
    .index("by_apiKeyId", ["apiKeyId"]),

  // Per-key API/MCP request log (Phase 2, #998, design §11 observability). EVERY
  // dispatcher call (query or mutation, success or error) writes one row here —
  // unlike apiIdempotency, which only ever sees claimed writes. Args are
  // PII-redacted before they reach this table (src/lib/api/request-log-redact.ts,
  // R-8.12.4/docs/pii-inventory.md) — this table stores what a key OWNER is
  // allowed to see about their own key's traffic, not a raw request capture.
  // Retention: 30 days (T-P2, proposed), aged out by the daily
  // "api-request-log-retention" cron (convex/crons.ts).
  apiRequestLog: defineTable({
    organizationId: v.string(),
    apiKeyId: v.string(),
    ts: v.number(),
    operation: v.string(),
    kind: v.union(v.literal("query"), v.literal("mutation")),
    status: v.union(v.literal("success"), v.literal("error")),
    errorCode: v.optional(v.string()),
    missingScope: v.optional(v.string()),
    latencyMs: v.number(),
    requestId: v.optional(v.string()),
    argsRedacted: v.optional(v.any()),
  })
    .index("by_apiKeyId_ts", ["apiKeyId", "ts"])
    .index("by_organizationId_ts", ["organizationId", "ts"]),

  // MiraKey — Mira (the in-app assistant, Phase 8 #1004) is the first
  // first-party MCP consumer: it answers a user's question by calling the
  // SAME curated dispatch()/MCP surface an external agent does, so it needs
  // its own `apiKeys` row per (org, user) to act as. Unlike a human-managed
  // key, the raw secret can't be a one-time-reveal-then-forget (Mira must
  // reuse it on every question), so it's encrypted at rest with the same
  // vault already trusted for round-tripping third-party secrets
  // (src/lib/crypto/secret-vault.ts, e.g. Xero OAuth tokens) — never sent to
  // the browser, decrypted only by src/server/mira.ts. One row per
  // (organizationId, userId): Mira always acts AS the asking user (never a
  // fixed "system" identity), so its effective permissions are exactly that
  // user's own live RBAC, same as every other agent token.
  miraKeys: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    apiKeyId: v.string(),
    encryptedToken: v.string(),
    createdAt: v.number(),
  })
    .index("by_organizationId_userId", ["organizationId", "userId"]),

  // MiraOrgSettings — one row per org, admin-configured (Mira LLM tool-calling).
  // Each org brings its OWN API key (encrypted at rest, same vault as the Xero
  // refresh token — src/lib/crypto/secret-vault.ts) and picks its own model
  // string; the platform never sees a shared LLM credential or bears the
  // spend. `baseUrl` is optional (empty/absent = OpenRouter, src/lib/mira/
  // llm-client.ts `DEFAULT_LLM_BASE_URL`) — any org can instead BYO a
  // different OpenAI-compatible endpoint (Azure OpenAI, a self-hosted vLLM/
  // Ollama/LM Studio server, ...). Not a secret — round-trips to the browser
  // freely, unlike the key. `writeAccessEnabled` is a deliberate admin
  // opt-in, default false: Mira's self-provisioning (any member gets a key
  // with no admin gate, see miraKeys above) is only safe when the preset is
  // fixed and read-only — moving to a write-capable preset needs a human,
  // deliberate act, not a silent upgrade the next time someone asks Mira a
  // question. See FEATUREDOCS/68.
  miraOrgSettings: defineTable({
    id: v.string(),
    organizationId: v.string(),
    openRouterKeyEncrypted: v.optional(v.string()),
    model: v.optional(v.string()),
    baseUrl: v.optional(v.string()),
    writeAccessEnabled: v.boolean(),
    updatedAt: v.number(),
    updatedById: v.optional(v.string()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"]),

  // MiraConversation — one ongoing thread per (org, user); "Clear conversation"
  // in the UI archives it (archivedAt) rather than deleting, so history is never
  // silently destroyed. A fresh message with no live (unarchived) conversation
  // starts a new one.
  miraConversations: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    archivedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId_userId", ["organizationId", "userId"]),

  // MiraMessage — one row per turn in a miraConversations thread. Shaped to
  // round-trip losslessly through an OpenAI-style chat-completions message
  // (role/content/tool_calls/tool_call_id) so rebuilding the LLM's conversation
  // history is a straight map, not a lossy re-derivation. `pendingConfirmation`
  // is only ever set on an assistant message whose tool call hit dispatcher.ts's
  // CONFIRMATION_REQUIRED gate — the chat UI renders it as a Confirm/Dismiss
  // card; confirming replays the SAME operation/args/idempotencyKey with
  // confirm:true (src/server/mira.ts), never by asking the model to retry.
  miraMessages: defineTable({
    id: v.string(),
    conversationId: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    role: v.union(v.literal("user"), v.literal("assistant"), v.literal("tool")),
    content: v.union(v.string(), v.null()),
    toolCalls: v.optional(v.any()),
    toolCallId: v.optional(v.string()),
    toolName: v.optional(v.string()),
    pendingConfirmation: v.optional(
      v.union(
        v.null(),
        v.object({
          operation: v.string(),
          args: v.any(),
          idempotencyKey: v.string(),
          summary: v.string(),
        }),
      ),
    ),
    createdAt: v.number(),
  })
    .index("by_cuid", ["id"])
    .index("by_conversationId", ["conversationId"]),

  // StoredFile — the org-association for a Convex-storage file (the byte store is
  // Convex `_storage`). The /api/files proxy authorises a serve by looking up this
  // record's org (replacing the old S3 org-prefixed-key path auth). organizationId
  // "avatars" = global (user avatars, viewable by any authed user); any other value =
  // org-scoped (only that org's members). See src/lib/storage.ts.
  storedFiles: defineTable({
    storageId: v.string(),
    organizationId: v.string(),
    folder: v.optional(v.string()),
    fileName: v.optional(v.string()),
    createdAt: v.optional(v.number()),
  })
    .index("by_storageId", ["storageId"])
    // Storage-visibility (#1077, A7): per-org byte usage on the site-admin org
    // list — surfaced, not quota-enforced. See convex/files.ts's getOrgStorageUsage.
    .index("by_organizationId", ["organizationId"]),

  // Webhook — outbound event endpoints (docs/designs/webhooks.md). The delivery
  // WORKER (HTTP send, HMAC signing, cron) stays in Next.js server code; only the
  // data lives here.
  webhooks: defineTable({
    id: v.string(),
    organizationId: v.string(),
    description: v.string(),
    url: v.string(),
    events: v.optional(v.string()), // JSON array of event names, default "[]"
    secret: v.string(),
    previousSecret: v.optional(v.string()),
    previousSecretExpiresAt: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
    disabledAt: v.optional(v.number()),
    consecutiveFailures: v.optional(v.number()),
    lastDeliveryAt: v.optional(v.number()),
    createdById: v.string(),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"]),

  // WebhookDelivery — the delivery queue + operator-facing delivery log.
  // `by_status_nextAttemptAt` is the worker's claim query (PENDING + backoff elapsed);
  // it is a GLOBAL scan (the cron worker processes all orgs).
  webhookDeliveries: defineTable({
    id: v.string(),
    organizationId: v.string(),
    webhookId: v.string(),
    event: v.string(),
    payload: v.string(),
    status: v.optional(v.string()), // "PENDING" | "SUCCEEDED" | "FAILED"
    attempts: v.optional(v.number()),
    nextAttemptAt: v.optional(v.number()),
    responseStatus: v.optional(v.number()),
    lastError: v.optional(v.string()),
    deliveredAt: v.optional(v.number()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_webhookId", ["webhookId"])
    .index("by_status_nextAttemptAt", ["status", "nextAttemptAt"]),

  // Category
  categories: defineTable({
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    parentId: v.optional(v.string()),
    description: v.optional(v.string()),
    icon: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    tags: v.optional(v.array(v.string())),
    suggestedCrewRoles: v.optional(v.array(v.string())),
    // WS1 (#940) — Xero account-coding cascade, level 3 (category default). Only
    // rendered/editable when the org has Xero linked (isXeroLinked); stored value
    // is retained but inert while unlinked. See convex/lib/xeroAccountCascade.ts.
    xeroAccountCode: v.optional(v.string()),
    // UX Phase 14 (D77, owner-approved 2026-11-24): the category's default Test & tag class and interval, inherited by
    // its OWN models (not by subcategories') unless a model sets its own. Absent = no default. Resolved in ONE place,
    // `convex/lib/categoryTestDefaults.ts`.
    defaultEquipmentClass: v.optional(enums.EquipmentClass),
    defaultTestIntervalMonths: v.optional(v.number()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_parentId", ["parentId"]),

  // Model
  models: defineTable({
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    manufacturer: v.optional(v.string()),
    modelNumber: v.optional(v.string()),
    sku: v.optional(v.string()),
    categoryId: v.optional(v.string()),
    description: v.optional(v.string()),
    image: v.optional(v.string()),
    images: v.optional(v.array(v.string())),
    manuals: v.optional(v.array(v.string())),
    specifications: v.optional(v.any()),
    customFields: v.optional(v.any()),
    defaultRentalPrice: v.optional(v.number()),
    dailyRate: v.optional(v.number()),
    weeklyRate: v.optional(v.number()),
    monthlyRate: v.optional(v.number()),
    defaultPurchasePrice: v.optional(v.number()),
    replacementCost: v.optional(v.number()),
    // WS11 (#950) — sales items. `salePrice` auto-prices a `type: "SALE"` line
    // (no fallback chain — unset requires manual entry, spec decision).
    // `saleStockQuantity` is a SINGLE per-model sale-stock pool, independent of
    // rental assets/bulk (decision: "we sell *a* SM58, not *our* SM58" —
    // new-stock sales decrement/restore THIS field, never a bulkAssets row).
    // Oversell is allowed (warn, never block); negative feeds the Overbookings
    // & Gaps board's "Sale stock to procure" section (convex/lib/overbookingBoard.ts).
    // Supersedes the WS3 (#942) `bulkAssets.saleStockQuantity` stub below, which
    // this workstream leaves in place (unused by the board from here on) rather
    // than migrating/dropping, to avoid a churny schema edit for an inert field.
    salePrice: v.optional(v.number()),
    saleStockQuantity: v.optional(v.number()),
    // UX Phase 14 (D41, owner-approved 2026-11-24) — re-order point for the
    // new-stock sale pool. Whole units >= 0. Absent = no reorder level set (never
    // read as 0). `Reserved`/`On hand` are DERIVED (convex/lib/saleStockFacts.ts).
    reorderLevel: v.optional(v.number()),
    weight: v.optional(v.number()),
    powerDraw: v.optional(v.number()),
    requiresTestAndTag: v.optional(v.boolean()),
    testAndTagIntervalDays: v.optional(v.number()),
    defaultEquipmentClass: v.optional(enums.EquipmentClass),
    defaultApplianceType: v.optional(enums.ApplianceType),
    defaultTestProfileId: v.optional(v.string()),
    // DEPRECATED (WS6 #945): superseded by `serviceSchedules` (fixed interval +
    // anchor date, not "N days since last service"). The one-time migrate
    // backfill (backfillMaintenanceSchedules.ts) seeds one schedule per model
    // that had this set (days -> nearest month). Removed from modelSchema/
    // model-form.tsx — the interactive create/edit form no longer reads or
    // writes it. Deliberately left wired in convex/models.ts's generic CRUD
    // (create/createIfMissing/update) and convex/modelWrites.ts, because CSV
    // bulk import/export (src/server/csv.ts) still reads/writes this column
    // directly via `api.models.createIfMissing`/`update` — migrating THAT
    // surface to serviceSchedules is a separate follow-up, out of scope here.
    // Left readable/nulled-out on old rows rather than dropped from the schema
    // in this PR — mirrors the WS9 clientContacts widen/migrate-now,
    // narrow/drop-later precedent — so a schema-strictness deploy doesn't race
    // the backfill actually being run in prod. Remove this field once the
    // backfill is confirmed in prod AND the CSV import/export surface is
    // migrated too.
    maintenanceIntervalDays: v.optional(v.number()),
    assetType: v.optional(enums.AssetType),
    barcodeLabelTemplate: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    isActive: v.optional(v.boolean()),
    // #1296 packing containers, build plan phase 2 — a model eligible to be
    // used as a container (case, tub, road box) regardless of which category
    // it sits in. OR'd with `containerCategoryIds` in `containerAssetSearch`,
    // not a replacement for it — a container model doesn't have to move out
    // of its normal equipment category.
    isContainer: v.optional(v.boolean()),
    // WS1 (#940) — Xero account-coding cascade, level 2 (model default), split
    // rental vs sale sides. `xeroSaleAccountCode` pairs with the future WS11/#950
    // sales-stock flow — the field exists now, no sale workflow is built here.
    // Xero-gated in the UI (categories/models/kits form's collapsed "Xero coding"
    // section); see convex/lib/xeroAccountCascade.ts.
    xeroRentalAccountCode: v.optional(v.string()),
    xeroSaleAccountCode: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_categoryId", ["categoryId"])
    .index("by_defaultTestProfileId", ["defaultTestProfileId"])
    .index("by_organizationId_sku", ["organizationId", "sku"])
    .index("by_isActive", ["isActive"])
    .searchIndex("search_name", { searchField: "name", filterFields: ["organizationId", "isActive"] })
    // Second index so the model picker (label = "{manufacturer} {name}") matches a
    // manufacturer term too — merged with name hits in convex/search.ts, the same
    // multi-index pattern assets uses for assetTag + serialNumber (no denormalized
    // field / backfill needed).
    .searchIndex("search_manufacturer", { searchField: "manufacturer", filterFields: ["organizationId", "isActive"] }),

  // Supplier
  suppliers: defineTable({
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    contactName: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    website: v.optional(v.string()),
    address: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    notes: v.optional(v.string()),
    accountNumber: v.optional(v.string()),
    paymentTerms: v.optional(v.string()),
    defaultLeadTime: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    isActive: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_name", ["organizationId", "name"])
    .searchIndex("search_name", { searchField: "name", filterFields: ["organizationId", "isActive"] }),

  // SupplierOrder
  supplierOrders: defineTable({
    id: v.string(),
    organizationId: v.string(),
    supplierId: v.string(),
    orderNumber: v.string(),
    type: enums.SupplierOrderType,
    status: v.optional(enums.SupplierOrderStatus),
    orderDate: v.optional(v.number()),
    expectedDate: v.optional(v.number()),
    receivedDate: v.optional(v.number()),
    subtotal: v.optional(v.number()),
    taxAmount: v.optional(v.number()),
    total: v.optional(v.number()),
    projectId: v.optional(v.string()),
    notes: v.optional(v.string()),
    createdById: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    // Invoice attachment (issue #789) — single-file 1:1 FK to fileUploads, not a
    // *Media join table: an order has at most one invoice, so the reorder/
    // multi-file/primary-photo machinery in convex/mediaWrites.ts would be
    // over-engineering for this shape (R-3.1 — model the actual cardinality).
    invoiceFileId: v.optional(v.string()),
    // UX Phase 13 (D71, owner-approved 2026-11-24). SUBHIRE orders only (the write layer
    // refuses other types). Optional, no backfill, no index. `returnDueDate`: the date the
    // supplier expects the gear back, moved by `extendHireNative` (never the sub-hire's
    // `hireEnd`). `returnedDate`: the date it actually went back, set only by
    // `markReturnedNative`. `On hire` / `Returned` are DERIVED from these
    // (`convex/lib/orderHireState.ts`); the stored `status` vocabulary is untouched.
    returnDueDate: v.optional(v.number()),
    returnedDate: v.optional(v.number()),
    // BK-P: the purchase-order number we quote to the supplier, separate from our own `orderNumber` (free text, <= 100).
    poNumber: v.optional(v.string()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_supplierId", ["supplierId"])
    .index("by_projectId", ["projectId"])
    .index("by_createdById", ["createdById"])
    .index("by_organizationId_supplierId", ["organizationId", "supplierId"])
    .index("by_organizationId_orderNumber", ["organizationId", "orderNumber"]),

  // SupplierOrderItem
  supplierOrderItems: defineTable({
    id: v.string(),
    orderId: v.string(),
    description: v.string(),
    quantity: v.optional(v.number()),
    unitPrice: v.optional(v.number()),
    lineTotal: v.optional(v.number()),
    modelId: v.optional(v.string()),
    assetId: v.optional(v.string()),
    notes: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_orderId", ["orderId"])
    .index("by_modelId", ["modelId"])
    .index("by_assetId", ["assetId"]),

  // SubHire
  subHires: defineTable({
    id: v.string(),
    organizationId: v.string(),
    supplierId: v.string(),
    projectId: v.optional(v.string()),
    createdById: v.string(),
    orderNumber: v.string(),
    supplierReference: v.optional(v.string()),
    status: v.optional(enums.SubHireStatus),
    hireStart: v.optional(v.number()),
    hireEnd: v.optional(v.number()),
    totalCost: v.optional(v.number()),
    totalCharge: v.optional(v.number()),
    pricingMode: v.optional(enums.SubHirePricingMode),
    orderTotalCost: v.optional(v.number()),
    orderTotalCharge: v.optional(v.number()),
    showOnDocs: v.optional(v.boolean()),
    paymentStatus: v.optional(enums.SubHirePaymentStatus),
    notes: v.optional(v.string()),
    defaultTargetCategoryId: v.optional(v.string()),
    defaultTargetGroupId: v.optional(v.string()),
    // WS7 #946 — 1:1 link to the purchase order raised with the supplier for this
    // sub-hire (the FK the data-linkage workstream adds; see FEATUREDOCS/39). Org- +
    // same-supplier-validated in convex/subHiresWrites.ts (assertRefInOrg + an
    // explicit supplierId match — a link only makes sense when both sides name the
    // same supplier). Cleared automatically when either side's supplier changes
    // (asset-form `supplierOrderId` precedent, issue #789). NOT copied by
    // duplicateSubHireNative — a duplicated sub-hire starts unlinked.
    supplierOrderId: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_supplierId", ["supplierId"])
    .index("by_projectId", ["projectId"])
    .index("by_createdById", ["createdById"])
    .index("by_defaultTargetCategoryId", ["defaultTargetCategoryId"])
    .index("by_defaultTargetGroupId", ["defaultTargetGroupId"])
    .index("by_organizationId_orderNumber", ["organizationId", "orderNumber"])
    .index("by_organizationId_supplierId", ["organizationId", "supplierId"])
    .index("by_organizationId_status", ["organizationId", "status"])
    .index("by_organizationId_projectId", ["organizationId", "projectId"])
    .index("by_supplierOrderId", ["supplierOrderId"]),

  // SubHireItem
  subHireItems: defineTable({
    id: v.string(),
    subHireId: v.string(),
    groupId: v.optional(v.string()),
    // Internal: not shown to or billed to the client. Stored only as `true`; off is an ABSENT field. The one
    // rule is convex/lib/internalLine.ts.
    internal: v.optional(v.literal(true)),
    modelId: v.optional(v.string()),
    description: v.string(),
    quantity: v.optional(v.number()),
    unitCost: v.optional(v.number()),
    unitCharge: v.optional(v.number()),
    pricingType: v.optional(enums.PricingType),
    duration: v.optional(v.number()),
    discount: v.optional(v.number()),
    showOnQuote: v.optional(v.boolean()),
    showOnDocs: v.optional(v.boolean()),
    sortOrder: v.optional(v.number()),
    targetCategoryId: v.optional(v.string()),
    targetGroupId: v.optional(v.string()),
    notes: v.optional(v.string()),
    // Set ONLY by subHiresWrites.coverShortfallNative: the facts of the one "cover this shortfall"
    // that created this item, so undoShortfallNative derives everything from server records
    // (never from client args). Describes one cover: never copied to a duplicated item.
    coverage: v.optional(
      v.object({ lineItemId: v.string(), quantityBefore: v.number(), quantityAfter: v.number(), createdOrder: v.boolean() }),
    ),
  })
    .index("by_cuid", ["id"])
    .index("by_subHireId", ["subHireId"])
    .index("by_groupId", ["groupId"])
    .index("by_modelId", ["modelId"])
    .index("by_targetCategoryId", ["targetCategoryId"])
    .index("by_targetGroupId", ["targetGroupId"]),

  // SubHireGroup
  subHireGroups: defineTable({
    id: v.string(),
    subHireId: v.string(),
    title: v.string(),
    sortOrder: v.optional(v.number()),
    quantity: v.optional(v.number()),
    cost: v.optional(v.number()),
    charge: v.optional(v.number()),
    discount: v.optional(v.number()),
    showOnQuote: v.optional(v.boolean()),
    showOnDocs: v.optional(v.boolean()),
    targetCategoryId: v.optional(v.string()),
    targetGroupId: v.optional(v.string()),
  })
    .index("by_cuid", ["id"])
    .index("by_subHireId", ["subHireId"])
    .index("by_targetCategoryId", ["targetCategoryId"])
    .index("by_targetGroupId", ["targetGroupId"]),

  // SupplierModelRate
  supplierModelRates: defineTable({
    id: v.string(),
    organizationId: v.string(),
    supplierId: v.string(),
    modelId: v.string(),
    lastUnitCost: v.number(),
    pricingType: v.optional(enums.PricingType),
    lastUsedAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_supplierId", ["supplierId"])
    .index("by_modelId", ["modelId"])
    .index("by_organizationId_supplierId_modelId", ["organizationId", "supplierId", "modelId"])
    .index("by_organizationId_supplierId", ["organizationId", "supplierId"])
    .index("by_organizationId_modelId", ["organizationId", "modelId"]),

  // Kit
  kits: defineTable({
    id: v.string(),
    organizationId: v.string(),
    assetTag: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    categoryId: v.optional(v.string()),
    status: v.optional(enums.KitStatus),
    condition: v.optional(enums.AssetCondition),
    locationId: v.optional(v.string()),
    weight: v.optional(v.number()),
    caseType: v.optional(v.string()),
    caseDimensions: v.optional(v.string()),
    image: v.optional(v.string()),
    images: v.optional(v.array(v.string())),
    barcode: v.optional(v.string()),
    qrCode: v.optional(v.string()),
    notes: v.optional(v.string()),
    purchaseDate: v.optional(v.number()),
    purchasePrice: v.optional(v.number()),
    customFieldValues: v.optional(v.any()),
    tags: v.optional(v.array(v.string())),
    checkMode: v.optional(enums.KitCheckMode),
    isPrep: v.optional(v.boolean()),
    isActive: v.optional(v.boolean()),
    // WS1 (#940) — Xero account-coding cascade, level 2 (kit default, kit parent
    // lines only — see xeroAccountCascade.ts). Xero-gated in the UI.
    xeroAccountCode: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_categoryId", ["categoryId"])
    .index("by_locationId", ["locationId"])
    .index("by_organizationId_assetTag", ["organizationId", "assetTag"])
    .index("by_status", ["status"])
    .index("by_isActive", ["isActive"])
    // isPrep is a filterField so the picker can exclude prep kits IN the search
    // (exact parity with the old `isActive===true && isPrep===false` JS filter) —
    // no post-filtering the bounded page (which could drop valid non-prep matches).
    .searchIndex("search_name", { searchField: "name", filterFields: ["organizationId", "isActive", "isPrep"] })
    // Second index so the kit picker (label = "{assetTag} - {name}") matches a tag
    // term too — merged with name hits in convex/search.ts (the assets tag+serial
    // pattern; no denormalized field / backfill needed).
    .searchIndex("search_assetTag", { searchField: "assetTag", filterFields: ["organizationId", "isActive", "isPrep"] }),

  // KitSerializedItem
  kitSerializedItems: defineTable({
    id: v.string(),
    organizationId: v.string(),
    kitId: v.string(),
    assetId: v.string(),
    position: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    addedAt: v.optional(v.number()),
    addedById: v.string(),
    notes: v.optional(v.string()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_kitId", ["kitId"])
    .index("by_assetId", ["assetId"])
    .index("by_addedById", ["addedById"])
    .index("by_organizationId_assetId", ["organizationId", "assetId"]),

  // KitBulkItem
  kitBulkItems: defineTable({
    id: v.string(),
    organizationId: v.string(),
    kitId: v.string(),
    bulkAssetId: v.string(),
    quantity: v.number(),
    position: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    addedAt: v.optional(v.number()),
    addedById: v.string(),
    notes: v.optional(v.string()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_kitId", ["kitId"])
    .index("by_bulkAssetId", ["bulkAssetId"])
    .index("by_addedById", ["addedById"]),

  // Asset
  assets: defineTable({
    id: v.string(),
    organizationId: v.string(),
    modelId: v.string(),
    assetTag: v.string(),
    serialNumber: v.optional(v.string()),
    customName: v.optional(v.string()),
    status: v.optional(enums.AssetStatus),
    condition: v.optional(enums.AssetCondition),
    purchaseDate: v.optional(v.number()),
    purchasePrice: v.optional(v.number()),
    purchaseSupplier: v.optional(v.string()),
    supplierId: v.optional(v.string()),
    purchaseOrderNumber: v.optional(v.string()),
    supplierOrderId: v.optional(v.string()),
    warrantyExpiry: v.optional(v.number()),
    notes: v.optional(v.string()),
    locationId: v.optional(v.string()),
    customFieldValues: v.optional(v.any()),
    lastTestAndTagDate: v.optional(v.number()),
    nextTestAndTagDate: v.optional(v.number()),
    barcode: v.optional(v.string()),
    qrCode: v.optional(v.string()),
    images: v.optional(v.array(v.string())),
    tags: v.optional(v.array(v.string())),
    isActive: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    kitId: v.optional(v.string()),
    parentAssetId: v.optional(v.string()),
    // Who owns the unit when it is not simply "Owned" by the org: an org member (`ownerUserId`, a
    // user id checked against `members`) OR free text (`ownerName`, e.g. "Sub-hire (Chameleon)").
    // Both absent = Owned. Never both set by the sheet; a member wins on read.
    ownerUserId: v.optional(v.string()),
    ownerName: v.optional(v.string()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_modelId", ["modelId"])
    .index("by_supplierId", ["supplierId"])
    .index("by_supplierOrderId", ["supplierOrderId"])
    .index("by_locationId", ["locationId"])
    .index("by_kitId", ["kitId"])
    .index("by_parentAssetId", ["parentAssetId"])
    .index("by_organizationId_assetTag", ["organizationId", "assetTag"])
    .index("by_status", ["status"])
    .index("by_isActive", ["isActive"]),
  // (No asset search index: the tag+serial search + its `convex/search.ts` query were
  // removed 2026-07-07 — every asset picker is a multi-select builder/table whose
  // chips need per-id label resolution, not a single-select combobox. Re-add both
  // alongside a real consumer.)

  // BulkAsset
  bulkAssets: defineTable({
    id: v.string(),
    organizationId: v.string(),
    modelId: v.string(),
    assetTag: v.string(),
    totalQuantity: v.optional(v.number()),
    availableQuantity: v.optional(v.number()),
    // Units reported missing on a job return, taken OFF `totalQuantity` until `Mark found…`
    // puts them back (`convex/lib/bulkOffStock.ts`, the ONE writer). Absent = 0.
    missingQuantity: v.optional(v.number()),
    // Returned DAMAGED on a job: likewise off totalQuantity until `Mark repaired…` (same writer). Absent = 0.
    damagedQuantity: v.optional(v.number()),
    purchasePricePerUnit: v.optional(v.number()),
    locationId: v.optional(v.string()),
    status: v.optional(enums.BulkAssetStatus),
    notes: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    isActive: v.optional(v.boolean()),
    // WS3 (#942) — minimal pre-WS11 stub, SUPERSEDED by `models.saleStockQuantity`
    // (WS11 #950): the sale-stock spec decision is a single PER-MODEL pool
    // ("we sell *a* SM58, not *our* SM58"), independent of any one bulk-asset
    // row, so the Overbookings & Gaps board's "Sale stock to procure" section
    // now reads `models.saleStockQuantity` instead (see
    // `convex/lib/overbookingBoard.ts` computeSaleStockToProcure). Left in the
    // schema (unused, always undefined in practice) rather than dropped — no
    // writer ever populated it, so there is nothing to migrate.
    saleStockQuantity: v.optional(v.number()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_modelId", ["modelId"])
    .index("by_locationId", ["locationId"])
    .index("by_organizationId_assetTag", ["organizationId", "assetTag"])
    .index("by_status", ["status"])
    .index("by_isActive", ["isActive"]),

  // AssetBulkChild
  assetBulkChildren: defineTable({
    id: v.string(),
    organizationId: v.string(),
    parentAssetId: v.string(),
    bulkAssetId: v.string(),
    quantity: v.number(),
    allocationMode: v.optional(enums.AccessoryAllocationMode),
    sortOrder: v.optional(v.number()),
    notes: v.optional(v.string()),
    addedAt: v.optional(v.number()),
    addedById: v.string(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_parentAssetId", ["parentAssetId"])
    .index("by_bulkAssetId", ["bulkAssetId"])
    .index("by_addedById", ["addedById"]),

  // ModelBulkAccessory
  modelBulkAccessories: defineTable({
    id: v.string(),
    organizationId: v.string(),
    modelId: v.string(),
    bulkAssetId: v.string(),
    quantity: v.number(),
    // Absent = DEFAULT (zero-migration back-compat, issue #794).
    inclusion: v.optional(enums.AccessoryInclusion),
    sortOrder: v.optional(v.number()),
    notes: v.optional(v.string()),
    addedAt: v.optional(v.number()),
    addedById: v.string(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_modelId", ["modelId"])
    .index("by_bulkAssetId", ["bulkAssetId"])
    .index("by_addedById", ["addedById"])
    .index("by_modelId_bulkAssetId", ["modelId", "bulkAssetId"]),

  // ModelCustomAccessory — a free-text (not-in-inventory) accessory every unit of
  // a model ships with. Materialises as a normal accessory child line keyed
  // `customAccessoryKey = "m:" + id`; excluded/added per line through the same
  // accessoryPlan arrays as a bulk accessory, using that key as the id.
  modelCustomAccessories: defineTable({
    id: v.string(),
    organizationId: v.string(),
    modelId: v.string(),
    name: v.string(),
    quantity: v.number(),
    inclusion: v.optional(enums.AccessoryInclusion),
    sortOrder: v.optional(v.number()),
    notes: v.optional(v.string()),
    addedAt: v.optional(v.number()),
    addedById: v.string(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_modelId", ["modelId"]),

  // KitAccessory — a Default/Optional extra a KIT ships with (an extension cable, a
  // case key), the kit-level twin of the model accessory tables. Exactly one of
  // `bulkAssetId` (stock) / `name` (free text, no stock) is set. Chosen per job through
  // the same accessoryPlan arrays as a model accessory; a free-text row's plan key is
  // `kitCustomAccessoryKey(id)` ("k:<id>"). Writes: convex/kitAccessoriesWrites.ts.
  kitAccessories: defineTable({
    id: v.string(),
    organizationId: v.string(),
    kitId: v.string(),
    bulkAssetId: v.optional(v.string()),
    name: v.optional(v.string()),
    quantity: v.number(),
    inclusion: v.optional(enums.AccessoryInclusion),
    sortOrder: v.optional(v.number()),
    notes: v.optional(v.string()),
    addedAt: v.optional(v.number()),
    addedById: v.string(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_kitId", ["kitId"])
    .index("by_bulkAssetId", ["bulkAssetId"]),

  // Location
  locations: defineTable({
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    address: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    type: v.optional(enums.LocationType),
    isDefault: v.optional(v.boolean()),
    parentId: v.optional(v.string()),
    notes: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    // UX Phase 14 (D42/D78, owner-approved 2026-11-24). All optional, no backfill.
    // Max stored items (assets + bulk lines + kits) the place is meant to hold. Absent
    // = unset (the UI says "not set", never 0%). Whole number >= 1.
    capacity: v.optional(v.number()),
    // When this location's bin label was last printed (epoch ms). Absent = never printed.
    labelPrintedAt: v.optional(v.number()),
    // When an asset, bulk asset or kit last moved INTO or OUT OF this location (epoch ms),
    // stamped by convex/lib/locationMovement.ts from every write that changes a stock
    // row's locationId (guarded by locationMovementGuard.test.ts). Absent = no movement
    // since this field shipped: printed "—", never guessed.
    lastMovementAt: v.optional(v.number()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_parentId", ["parentId"]),

  // MaintenanceRecord
  maintenanceRecords: defineTable({
    id: v.string(),
    organizationId: v.string(),
    kitId: v.optional(v.string()),
    projectId: v.optional(v.string()),
    type: enums.MaintenanceType,
    status: v.optional(enums.MaintenanceStatus),
    title: v.string(),
    description: v.optional(v.string()),
    reportedById: v.optional(v.string()),
    assignedToId: v.optional(v.string()),
    scheduledDate: v.optional(v.number()),
    completedDate: v.optional(v.number()),
    cost: v.optional(v.number()),
    partsUsed: v.optional(v.string()),
    attachments: v.optional(v.array(v.string())),
    photos: v.optional(v.array(v.string())),
    result: v.optional(enums.MaintenanceResult),
    nextDueDate: v.optional(v.number()),
    tags: v.optional(v.array(v.string())),
    // Incident-report fields (FEATUREDOCS/64) — set only on records created via the
    // "Report Issue" flow or an immediate check-item FAIL; absent on ordinary
    // manually-created maintenance records. lineItemId links back to the specific
    // ProjectLineItem the issue was reported against, when there was one.
    incidentType: v.optional(enums.IncidentType),
    incidentSeverity: v.optional(enums.IncidentSeverity),
    lineItemId: v.optional(v.string()),
    // WS6 #945 — recurring preventative maintenance. Absent on every pre-existing
    // row (ad-hoc REPAIR/INSPECTION/etc. records, and the dead-end nextDueDate
    // above) = not schedule-generated (zero-migration, back-compat).
    // `serviceScheduleId` links a generated cycle back to its `serviceSchedules`
    // row; `poolQuantitySnapshot` freezes the pool denominator (unit count for
    // SERIALIZED, summed totalQuantity for BULK) AT GENERATION TIME, so "18 of
    // 120" stays stable even if the model's fleet is resized mid-cycle.
    serviceScheduleId: v.optional(v.string()),
    poolQuantitySnapshot: v.optional(v.number()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_kitId", ["kitId"])
    .index("by_projectId", ["projectId"])
    .index("by_reportedById", ["reportedById"])
    .index("by_assignedToId", ["assignedToId"])
    .index("by_status", ["status"])
    .index("by_scheduledDate", ["scheduledDate"])
    .index("by_lineItemId", ["lineItemId"])
    // Range-scan an org's OPEN maintenance whose scheduledDate has arrived
    // (dashboardStats.maintenanceDue) — bounds the reactive read-set to the due
    // records instead of collecting the whole org's maintenance table.
    .index("by_organizationId_status_scheduledDate", ["organizationId", "status", "scheduledDate"])
    // WS6 #945: find a schedule's existing cycles (merge semantics — "is there
    // already an open cycle for this schedule?") and the idempotency lookup for
    // a specific (schedule, dueDate) pair, without a whole-org scan.
    .index("by_serviceScheduleId", ["serviceScheduleId"])
    .index("by_serviceScheduleId_scheduledDate", ["serviceScheduleId", "scheduledDate"]),

  // ServiceSchedule (WS6 #945) — fixed-calendar recurring preventative-maintenance
  // cadence for a model (issue #936 tracking issue's Tier-2 "recurring PM,
  // non-blocking" decision). Convex-native — no Prisma equivalent; superseded
  // `models.maintenanceIntervalDays` (a one-time migrate backfill seeds one
  // schedule per model that had it — see backfillMaintenanceSchedules.ts).
  // Cadence is INTERVAL + ANCHOR, not "N days after last service": the whole
  // pool comes due together on a fixed calendar cycle and late completion does
  // NOT shift the next due date (see convex/lib/serviceScheduleCore.ts).
  serviceSchedules: defineTable({
    id: v.string(),
    organizationId: v.string(),
    modelId: v.string(),
    name: v.string(),
    intervalMonths: v.number(),
    anchorDate: v.number(), // epoch ms — the first/reference due date
    instructions: v.optional(v.string()),
    isActive: v.optional(v.boolean()), // absent = active (default true, zero-migration)
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_modelId", ["modelId"])
    .index("by_organizationId_modelId", ["organizationId", "modelId"]),

  // MaintenanceRecordAsset — polymorphic (WS6 #945, checkRecords-pattern extension).
  // Two row KINDS share this table (discriminated by `kind`, absent = "LINK" for
  // zero-migration back-compat with every pre-existing row):
  //   • "LINK" (default/legacy) — the ORIGINAL meaning: this asset is linked to
  //     the maintenance record for the hold/release state machine
  //     (maintenanceWrites.ts). `assetId` is always set.
  //   • "CHECKOFF" — a WS6 recurring-PM progress row, NEVER touched by the
  //     hold/release machinery (maintenanceWrites.ts filters these out — see the
  //     `isLinkRow` helper there). Append-only + auditable, checkRecords-style:
  //       - serialised unit done:  { assetId, completedAt, completedById }
  //       - bulk session:          { bulkAssetId, quantity, completedAt, completedById }
  //     "Check all remaining" is one session row for the outstanding quantity.
  // Keeping both kinds in one table (rather than a new table) mirrors the
  // checkRecords polymorphic shape the spec calls out; the `kind` discriminator
  // is what keeps the two meanings from colliding when a PM record is later
  // edited through the ordinary maintenance form (which only ever touches LINK
  // rows).
  maintenanceRecordAssets: defineTable({
    id: v.string(),
    maintenanceRecordId: v.string(),
    assetId: v.optional(v.string()),
    kind: v.optional(v.union(v.literal("LINK"), v.literal("CHECKOFF"))),
    bulkAssetId: v.optional(v.string()),
    quantity: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    completedById: v.optional(v.string()),
  })
    .index("by_cuid", ["id"])
    .index("by_maintenanceRecordId", ["maintenanceRecordId"])
    .index("by_assetId", ["assetId"])
    .index("by_maintenanceRecordId_assetId", ["maintenanceRecordId", "assetId"])
    .index("by_bulkAssetId", ["bulkAssetId"]),

  // One part ordered or used on a maintenance record (UX Phase 14, D76). The record's COST is DERIVED
  // (parts + labour, convex/lib/maintenanceCost.ts), never stored; `maintenanceRecords.cost` is the LABOUR.
  // "On order" vs "arrived" is derived: `arrivedAt` absent = on order.
  maintenanceParts: defineTable({
    id: v.string(),
    organizationId: v.string(),
    maintenanceRecordId: v.string(),
    name: v.string(), // 1-200
    supplierName: v.optional(v.string()), // free text, <= 200
    quantity: v.number(), // whole number >= 1
    unitPrice: v.optional(v.number()), // >= 0; absent = unpriced (NOT $0)
    etaDate: v.optional(v.number()), // epoch ms
    arrivedAt: v.optional(v.number()), // epoch ms; absent = on order
    sortOrder: v.optional(v.number()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_maintenanceRecordId", ["maintenanceRecordId"]),

  // Client
  clients: defineTable({
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    type: v.optional(enums.ClientType),
    contactName: v.optional(v.string()),
    contactEmail: v.optional(v.string()),
    contactPhone: v.optional(v.string()),
    billingAddress: v.optional(v.string()),
    billingLatitude: v.optional(v.number()),
    billingLongitude: v.optional(v.number()),
    shippingAddress: v.optional(v.string()),
    shippingLatitude: v.optional(v.number()),
    shippingLongitude: v.optional(v.number()),
    taxId: v.optional(v.string()),
    // T3 (#1091) — a hard short-circuit read by recalcProjectTotals: an exempt
    // client's projects produce zero tax regardless of any project/line rate,
    // never layered against them. taxExemptReason is free text (e.g. a
    // government PO or resale-certificate reference) — see
    // docs/designs/tax-model.md §2 for why there's no separate certificate-ref
    // field and no jurisdiction/scope/expiry (M2 scope only).
    taxExempt: v.optional(v.boolean()),
    taxExemptReason: v.optional(v.string()),
    paymentTerms: v.optional(v.string()),
    defaultDiscount: v.optional(v.number()),
    notes: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    isActive: v.optional(v.boolean()),
    // WS1 (#940) — client payment profile drives invoice generation ("deposit not
    // yet invoiced" nudge chips): FULL_UPFRONT (one FULL invoice) or DEPOSIT_BALANCE
    // (a DEPOSIT invoice up front, a BALANCE invoice later). `profileDepositPercent`
    // is % of the tax-INCLUSIVE project total; absent = the org-wide 25% default
    // (see src/lib/validations/client.ts). Absent `paymentProfile` = FULL_UPFRONT.
    paymentProfile: v.optional(enums.ClientPaymentProfile),
    profileDepositPercent: v.optional(v.number()),
    // Xero contact mapping (Xero-linked orgs only) — set by the client-detail
    // "Xero contact" card, or auto-created + stored back on first invoice push if
    // unmapped (see src/server/xero.ts pushInvoiceToXero). `xeroContactName` is a
    // display snapshot (avoids a live Xero call just to show the linked name).
    xeroContactId: v.optional(v.string()),
    xeroContactName: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_isActive", ["isActive"])
    .searchIndex("search_name", { searchField: "name", filterFields: ["organizationId", "isActive"] }),

  // ClientContact (WS9 #948 — multiple contacts per client, expand phase).
  // DIRECT (carries organizationId). Child table for `clients` — a client with zero
  // contacts stays valid; the embedded clients.contactName/Email/Phone fields stay
  // live as read-only legacy during the migration window (see FEATUREDOCS/63).
  // `isPrimary`: exclusive-per-client, "absent = false" (mirrors mediaWrites.ts's
  // setPrimaryNative pattern). Cap of 50 contacts/client enforced in the write layer.
  clientContacts: defineTable({
    id: v.string(),
    organizationId: v.string(),
    clientId: v.string(),
    name: v.optional(v.string()),
    role: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    notes: v.optional(v.string()),
    isPrimary: v.optional(v.boolean()),
    sortOrder: v.optional(v.number()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_clientId", ["clientId"]),

  // CrewDocument (UX Phase 13, D72, owner-approved 2026-11-24). DIRECT, child of crewMembers.
  // Identity and licence material (R-8.12): visible only to the member themself or `crew:update`
  // on a user session (`crewDocumentsVisible`); the bytes live in the `crew-documents` stored-file
  // folder, which `/api/files` refuses (a gated route serves them). Expiry STATE is derived on read.
  crewDocuments: defineTable({
    id: v.string(),
    organizationId: v.string(),
    crewMemberId: v.string(),
    fileId: v.string(),
    kind: v.union(v.literal("LICENCE"), v.literal("TICKET"), v.literal("INSURANCE"), v.literal("CONTRACT"), v.literal("ID"), v.literal("OTHER")),
    name: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    createdAt: v.number(),
    createdById: v.string(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_crewMemberId", ["crewMemberId"])
    .index("by_fileId", ["fileId"]),

  // SupplierContact (UX Phase 13, B3, owner-approved 2026-11-25). DIRECT. More people at a
  // supplier than the one embedded `suppliers.contactName/email/phone` (which stays). No
  // primary flag: the embedded contact IS the primary. Cap 50/supplier in the write layer.
  supplierContacts: defineTable({
    id: v.string(),
    organizationId: v.string(),
    supplierId: v.string(),
    name: v.optional(v.string()),
    role: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    notes: v.optional(v.string()),
    // BK-P: the supplier's primary contact (at most one; absent = false). Written only by `makeContactPrimaryNative`.
    isPrimary: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_supplierId", ["supplierId"]),

  // SupplierDocument (B3). DIRECT. A file on the supplier (insurance, contract, licence) with
  // an optional expiry. `fileId` points at `fileUploads`; expiry STATE is derived on read
  // (`documentExpiry`), never stored. Cap 100/supplier in the write layer.
  supplierDocuments: defineTable({
    id: v.string(),
    organizationId: v.string(),
    supplierId: v.string(),
    fileId: v.string(),
    name: v.string(),
    kind: v.optional(v.string()),
    expiryDate: v.optional(v.number()),
    notes: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_supplierId", ["supplierId"])
    .index("by_fileId", ["fileId"]),

  // SupplierOrderFile (B3). DIRECT. The order's PO / docket / other files. The invoice keeps
  // its own 1:1 slot (`supplierOrders.invoiceFileId`), so there is no INVOICE kind here.
  supplierOrderFiles: defineTable({
    id: v.string(),
    organizationId: v.string(),
    orderId: v.string(),
    fileId: v.string(),
    kind: v.union(v.literal("PO"), v.literal("DOCKET"), v.literal("OTHER")),
    name: v.optional(v.string()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_orderId", ["orderId"])
    .index("by_fileId", ["fileId"]),

  // Project
  projects: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectNumber: v.string(),
    name: v.string(),
    clientId: v.optional(v.string()),
    // Per-project contact picker (WS9 #948) — defaults to the client's primary
    // contact when unset. Org + belongs-to-project's-client validated on write
    // (projectWrites.ts); cleared when the project's clientId changes.
    clientContactId: v.optional(v.string()),
    status: v.optional(enums.ProjectStatus),
    type: v.optional(enums.ProjectType),
    description: v.optional(v.string()),
    locationId: v.optional(v.string()),
    siteContactName: v.optional(v.string()),
    siteContactPhone: v.optional(v.string()),
    siteContactEmail: v.optional(v.string()),
    accessNote: v.optional(v.string()),
    loadInDate: v.optional(v.number()),
    loadInTime: v.optional(v.string()),
    eventStartDate: v.optional(v.number()),
    eventStartTime: v.optional(v.string()),
    eventEndDate: v.optional(v.number()),
    eventEndTime: v.optional(v.string()),
    loadOutDate: v.optional(v.number()),
    loadOutTime: v.optional(v.string()),
    // WS2 (#941) — the two-window date model. `projectStartDate`/`projectEndDate`
    // are the "gear committed" window availability/conflicts read; they default to
    // the rental window at READ TIME via `getProjectWindow` (src/lib/project-window.ts
    // + convex/lib/projectWindow.ts) — NOT stored duplication (R-3.1). loadIn/loadOut
    // and event* are DEPRECATED (kept for one rollout cycle — see FEATUREDOCS/10):
    // loadInDate/Time → projectStartDate/Time, loadOutDate/Time → projectEndDate/Time
    // is the intended replacement; eventStartDate/eventEndDate have no replacement
    // (dropped, not migrated). Do not add new writers of the deprecated fields.
    projectStartDate: v.optional(v.number()),
    projectStartTime: v.optional(v.string()),
    projectEndDate: v.optional(v.number()),
    projectEndTime: v.optional(v.string()),
    rentalStartDate: v.optional(v.number()),
    rentalEndDate: v.optional(v.number()),
    projectManagerId: v.optional(v.string()),
    // The job's packer on the floor (Phase 4, owner-approved 2026-11-19): a
    // member user id, or absent for "no packer". Server-owned: written ONLY by
    // `projectWrites.setPackerNative` (org + member checked, audited).
    packerUserId: v.optional(v.string()),
    // Derived billing weeks/days (#943) — the project-level "billed as N wk M d"
    // summary is DERIVED from rentalStartDate/rentalEndDate via
    // convex/lib/billingDerivation.ts `deriveBillingSummary`, never persisted.
    // These are ONLY the manual override + "edited" marker: absent = derived,
    // present = user-entered override. Replaces the retired
    // defaultRentalPeriod/defaultRentalQuantity + RentalPeriod enum (dead since
    // migration 20260617000000 — see FEATUREDOCS/10).
    billingWeeksOverride: v.optional(v.number()),
    billingDaysOverride: v.optional(v.number()),
    taxRate: v.optional(v.number()),
    equipmentRevenue: v.optional(v.number()),
    // WS11 (#950) — additive revenue/COGS buckets for SALE lines. `subtotal` =
    // equipmentRevenue + serviceRevenue + saleRevenue (convex/lib/recalc.ts).
    // `saleCostTotal` is the resolved COGS chain (asset.purchasePrice ->
    // model.defaultPurchasePrice -> bulkAsset.purchasePricePerUnit ->
    // model.replacementCost) so sale margin is visible in the P&L panel
    // (convex/projectCosts.ts) the same way service/labour/sub-hire costs are.
    saleRevenue: v.optional(v.number()),
    saleCostTotal: v.optional(v.number()),
    serviceCostTotal: v.optional(v.number()),
    labourCostTotal: v.optional(v.number()),
    subHireCostTotal: v.optional(v.number()),
    margin: v.optional(v.number()),
    crewNotes: v.optional(v.string()),
    internalNotes: v.optional(v.string()),
    clientNotes: v.optional(v.string()),
    subtotal: v.optional(v.number()),
    discountPercent: v.optional(v.number()),
    discountAmount: v.optional(v.number()),
    taxAmount: v.optional(v.number()),
    // T3 (#1091, docs/designs/tax-model.md §5) — recalc OUTPUTS alongside
    // taxAmount, stripped from client patches the same way (PROJECT_MONEY_ANCHORS
    // in projectWrites.ts). taxBreakdown is a JSON-stringified array of
    // { rate: number; amount: number }, one entry per distinct non-zero-taxable-base
    // rate group, descending by rate — [] means "computed, no taxable lines";
    // absent means "never recalculated" (pre-T3 rows). taxStatus disambiguates
    // WHY a resolved rate is zero: EXEMPT (the client's flag applied), UNSET
    // (nothing was ever configured anywhere in the cascade), or COMPUTED
    // (a real resolved rate, including a deliberate 0% line) — a document must
    // never render a bare "$0.00" for EXEMPT/UNSET, since that reads as a
    // determination rather than what it actually is.
    taxBreakdown: v.optional(v.string()),
    taxStatus: v.optional(v.union(v.literal("EXEMPT"), v.literal("UNSET"), v.literal("COMPUTED"))),
    total: v.optional(v.number()),
    // #940 (WS1 — finance model) landed: deposit % now lives on the CLIENT payment
    // profile (clients.paymentProfile/profileDepositPercent), not the project — a
    // project has no independent deposit rate, it inherits its client's. depositPaid/
    // invoicedTotal are DERIVED, recalc-owned money anchors (see convex/lib/recalc.ts
    // deriveInvoiceTotals) — summed from this project's non-VOID invoices, same as
    // equipmentRevenue/subtotal/total above. Never client-writable (stripped in
    // projectWrites.ts's PROJECT_MONEY_ANCHORS the same way the others are).
    //
    // DEPRECATED, kept for one rollout cycle (same pattern as loadInDate/eventStartDate
    // above): #940's original removal of this field from the validator broke the prod
    // deploy — real hand-typed wizard values (project-wizard.tsx, pre-#940) are still
    // stored on live project documents, and Convex schema validation rejects a push
    // where an existing document has a field the validator no longer declares. Re-added
    // as optional so it round-trips harmlessly; nothing reads or writes it anymore.
    // `backfillStripProjectDepositPercent.ts` strips it from every project so this can
    // be fully deleted from the validator in a follow-up once that's run and confirmed.
    depositPercent: v.optional(v.number()),
    depositPaid: v.optional(v.number()),
    invoicedTotal: v.optional(v.number()),
    // #986 — THE revision counter for this project. Project v2 == Quote v2 ==
    // the projectSnapshots row taken at v2; there is deliberately no second
    // counter anywhere (R-3.1). SERVER-OWNED: written only by createNative
    // (seeded to 1) and quotesWrites.newVersionNative, and stripped from every
    // generic client patch the same way PROJECT_MONEY_ANCHORS are. Optional so
    // pre-#986 documents validate; absent ⇒ 1 via `projectRevision()`
    // (convex/lib/quoteState.ts), and `backfillQuoteRevisions.ts` stamps it.
    revision: v.optional(v.number()),
    // #1080/#1085 — the version currently projected onto the live tables.
    // `revision` above is now PURELY the allocator (highest number ever handed
    // out); this is the pointer a promote (Phase 2) can point at an OLDER
    // number without renumbering anything. SERVER-OWNED, same treatment as
    // `revision`: written only by `createNative` (seeded to 1),
    // `quotesWrites.newVersionNative` and `projectVersionsWrites.saveVersionNative`
    // (Phase 2 adds `promoteRevisionNative`), stripped from every generic client
    // patch. Absent ⇒ `revision` via `projectLiveRevision()` (convex/lib/quoteState.ts)
    // — every pre-#1085 project. `backfillProjectLiveRevision.ts` stamps it
    // (belt-and-braces, not a correctness dependency — the coalesce already
    // makes every pre-existing project read correctly).
    liveRevision: v.optional(v.number()),
    // #1226 — Phase 1 of "Project versioning v2" (parent #1221,
    // docs/designs/project-versioning-v2.md §4.2/§6/§7). Points at the
    // `projectVersions` row that is this project's LIVE version — a real FK,
    // unlike the numeric-only `revision`/`liveRevision` pair above (the
    // OLDER snapshot-based version-switching model, `projectVersionsWrites.ts`
    // / `projectSnapshots`, which this program supersedes in a later phase —
    // the two are independent for now, do not conflate them). Optional on
    // arrival so every pre-existing project row stays valid; the backfill
    // (`backfillProjectVersions.ts`) stamps one onto every project INCLUDING
    // templates. Narrowing to required is a later step once the backfill is
    // proven complete in prod (not part of this PR). SERVER-OWNED, same
    // treatment as `revision`/`liveRevision` — Phase 1 has no writer of this
    // field other than the backfill; a later phase adds the real mutations.
    // NOTHING reads this field yet — it is purely additive in this phase.
    liveVersionId: v.optional(v.string()),
    // #1230 — Phase 4 of "Project versioning v2" (parent #1221): the whole
    // 4-tier lock system (LockTier/JUSTIFY/HARD_LOCKED/unlock sessions)
    // collapses to this ONE boolean. Applies to the LIVE version only — a
    // non-live `projectVersions` row is always writable in every field family
    // regardless of this flag (see `convex/lib/projectLocks.ts`'s
    // `assertPricingUnlocked`). Optional on arrival; absent ⇒ false (matches
    // every pre-#1230 project — `backfillProjectPricingLock.ts` sets it true
    // wherever a live SENT/ACCEPTED quote or a CONFIRMED+ status already
    // implies pricing should read as locked, so nothing silently unlocks the
    // moment this ships). SERVER-OWNED: written only by
    // `projectPricingLockWrites.ts`'s `lockPricingNative`/`unlockPricingNative`,
    // `quotesWrites.sendNative` (sets true when it sends the LIVE revision),
    // `quotesWrites.recallNative` (clears it when it recalls the LIVE
    // revision's quote), and `projectWrites.updateStatusNative` (sets true on
    // a transition INTO CONFIRMED) — never touched by `versions.makeLiveNative`
    // (a pointer flip changes nothing about "does this job have a quote out",
    // D54) and never cleared by a status revert (D57 — only a person lowers
    // it, via `unlockPricingNative`).
    pricingLocked: v.optional(v.boolean()),
    pricingLockedAt: v.optional(v.number()),
    pricingLockedById: v.optional(v.string()),
    // Denormalized at write time (same pattern as the deleted
    // `projectUnlockSessions.openedByName`) so the lock strip can render "locked
    // by X" with no extra join.
    pricingLockedByName: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    isTemplate: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_locationId", ["locationId"])
    .index("by_projectManagerId", ["projectManagerId"])
    .index("by_organizationId_projectNumber", ["organizationId", "projectNumber"])
    .index("by_status", ["status"])
    .index("by_clientId", ["clientId"])
    .index("by_rentalStartDate_rentalEndDate", ["rentalStartDate", "rentalEndDate"])
    // Range-scan an org's projects by rental date (fleet ROI window). A prefix
    // take + filter reads the wrong projects once an org outgrows the cap.
    .index("by_organizationId_rentalStartDate", ["organizationId", "rentalStartDate"])
    // Range-scan an org's overdue projects by rentalEndDate (dashboardStats.
    // overdueReturns) — bounds the reactive read-set to past-end-date projects
    // instead of collecting the whole org's projects table.
    .index("by_organizationId_rentalEndDate", ["organizationId", "rentalEndDate"])
    // WS2 (#941) — range-scan an org's BACKFILLED projectStartDate (the availability
    // candidate scan in convex/overbooking.ts). Only catches projects with
    // projectStartDate explicitly set; the scan pairs this with a rental-index
    // fallback for projects where it's still unset (getProjectWindow's coalesce).
    .index("by_organizationId_projectStartDate", ["organizationId", "projectStartDate"])
    .index("by_isTemplate", ["isTemplate"])
    .index("by_organizationId_status", ["organizationId", "status"])
    // Job types (Settings → Job types): "does any job still use this type" for the Undo of an add.
    .index("by_organizationId_type", ["organizationId", "type"]),
  // (No project search index: the app never picks a project in a combobox — projects
  // are created/edited, never selected — so its `convex/search.ts` query was removed
  // 2026-07-07. Re-add both alongside a real single-select project picker.)

  // ProjectVersion — #1226, Phase 1 of "Project versioning v2" (parent #1221,
  // docs/designs/project-versioning-v2.md §4.2/§6/§7). A real row per version
  // of a project, replacing the numeric-only `revision`/`liveRevision`
  // counters (above) with an actual entity a child row can point at. This
  // phase only adds the table + columns and backfills exactly one version per
  // project (`backfillProjectVersions.ts`) — NOTHING in the app reads this
  // table or the new `versionId`/`lineageId`/`liveVersionId` columns yet, so
  // it changes no existing behaviour. A later phase adds the save/switch/
  // promote mutations and wires reads up to it.
  //
  // `number` — v1..vN, allocated by the PROJECT (not global), never reused.
  // No uniqueness constraint exists at the Convex-index level (CLAUDE.md);
  // enforced by construction instead — this phase's backfill gives every
  // project exactly one version, numbered 1, so no collision is possible yet.
  // A later phase's allocator must continue to hand out numbers by reading
  // this project's current max and never reusing one.
  //
  // `contentState` — "ready" (this version's content is fully represented,
  // either by its own PLAN FIELDS + the live tables' versionId-tagged rows
  // for the live version, or eventually by a captured snapshot for a
  // non-live one) vs "missing" (a pre-versioning revision — e.g. a sent quote
  // from before this program existed — whose exact content was never
  // captured and can't be reconstructed). This phase's backfill only ever
  // writes "ready": it creates ONE version representing each project's
  // CURRENT state, which by definition it can fully represent by tagging the
  // live rows. "missing" is for a future phase that may synthesize
  // placeholder rows for un-capturable history.
  //
  // PLAN FIELDS (rentalStartDate .. clientNotes below) are present ONLY on a
  // NON-live version (the swap model, later phase): a live version's plan
  // lives on `projects` itself, which is what the live tables' versionId tag
  // points at. This phase's backfill creates only LIVE versions, so it never
  // populates any of them — they exist here so the column shape is already
  // correct for the phase that starts writing non-live versions.
  //
  // Deliberately NO totals fields (a non-live version's totals depend partly
  // on live crew assignments and sub-hire costs matched by lineage —
  // `convex/lib/recalc.ts` — which drift without anyone touching the
  // version; a stored copy would go stale, R-3.1) and NO `pricingLocked`
  // (that's one boolean on `projects`, added in a later phase — Phase 4).
  projectVersions: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    number: v.number(),
    label: v.optional(v.string()), // bounded ≤60 by the writer, mirrors quotes.label
    basedOnVersionId: v.optional(v.string()),
    createdAt: v.number(),
    createdById: v.string(),
    contentState: v.union(v.literal("ready"), v.literal("missing")),
    // Plan fields — see block comment above. Mirrors the shape/types of the
    // matching field on `projects` 1:1 (R-3.1: one definition of what a
    // project's plan looks like, not a hand-maintained second copy).
    rentalStartDate: v.optional(v.number()),
    rentalEndDate: v.optional(v.number()),
    projectStartDate: v.optional(v.number()),
    projectStartTime: v.optional(v.string()),
    projectEndDate: v.optional(v.number()),
    projectEndTime: v.optional(v.string()),
    loadInDate: v.optional(v.number()),
    loadInTime: v.optional(v.string()),
    eventStartDate: v.optional(v.number()),
    eventStartTime: v.optional(v.string()),
    eventEndDate: v.optional(v.number()),
    eventEndTime: v.optional(v.string()),
    loadOutDate: v.optional(v.number()),
    loadOutTime: v.optional(v.string()),
    billingWeeksOverride: v.optional(v.number()),
    billingDaysOverride: v.optional(v.number()),
    taxRate: v.optional(v.number()),
    discountPercent: v.optional(v.number()),
    discountAmount: v.optional(v.number()),
    depositPercent: v.optional(v.number()),
    clientId: v.optional(v.string()),
    clientContactId: v.optional(v.string()),
    locationId: v.optional(v.string()),
    siteContactName: v.optional(v.string()),
    siteContactPhone: v.optional(v.string()),
    siteContactEmail: v.optional(v.string()),
    accessNote: v.optional(v.string()),
    type: v.optional(enums.ProjectType),
    description: v.optional(v.string()),
    crewNotes: v.optional(v.string()),
    internalNotes: v.optional(v.string()),
    clientNotes: v.optional(v.string()),
  })
    // Point lookup for a project's numbered versions + the future allocator's
    // "what's the max number so far" scan. `projectId` alone is a GLOBAL
    // index (same shape as `quotes.by_projectId_version` /
    // `by_cuid` elsewhere) — every reader MUST also check `organizationId`
    // against the caller's own org (see convex/lib/projectVersionState.ts).
    .index("by_projectId_number", ["projectId", "number"])
    .index("by_organizationId", ["organizationId"])
    // Not in the issue's literal index list, but every other table in this
    // schema (Prisma-mirrored or Convex-native) carries a `by_cuid` lookup on
    // its stored cuid `id` — `basedOnVersionId` will need exactly this once a
    // later phase starts resolving it.
    .index("by_cuid", ["id"]),

  // ProjectLineItem
  projectLineItems: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    // `TEXT` = a text line (a heading or note inside a category / group): no model, quantity, price, status or
    // stock, never money, demand or warehouse work. Written only by convex/lineItemTextWrites.ts; the one
    // predicate is convex/lib/textLine.ts (`isTextLine`).
    type: v.optional(enums.StoredLineItemType),
    // WS11 (#950) — set only on `type: "SALE"` lines, never inferred/derived.
    // NEW_STOCK = no rental-asset impact (decrements models.saleStockQuantity).
    // FROM_RENTAL_STOCK = sold out of owned stock (assetId -> AssetStatus
    // "SOLD"; bulkAssetId -> adjustBulkTotal). See convex/lib/saleStock.ts.
    saleMode: v.optional(enums.SaleMode),
    // 2026-08 warehouse sales-prep split — set only on NEW_STOCK sale lines
    // (no underlying asset to scan, so this is a plain checklist timestamp,
    // deliberately NOT the asset/unit-scan-driven `prepStatus` field below).
    // Absent = needs picking; set = picked. See convex/warehouseWrites.ts's
    // setSalePicked and FEATUREDOCS/67.
    salePickedAt: v.optional(v.number()),
    modelId: v.optional(v.string()),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    kitId: v.optional(v.string()),
    isKitChild: v.optional(v.boolean()),
    childKind: v.optional(enums.LineItemChildKind),
    parentLineItemId: v.optional(v.string()),
    // Durable per-line accessory selection (issue #794) — the parent line's
    // authority for its effective accessory set. Absent = template behaviour
    // (all model DEFAULTs, no OPTIONALs). See resolveLineAccessoryPlan.
    accessoryPlan: v.optional(enums.AccessoryPlanArg),
    // Denormalized copy of the tier ("DEFAULT" | "OPTIONAL") stamped onto an
    // accessory CHILD line at creation time (issue #794 follow-up), so warehouse
    // checkout gating can read the tier straight off the child without
    // cross-referencing the parent's accessoryPlan/model config. Only set on
    // lines with isKitChild + childKind === "ACCESSORY".
    accessoryInclusion: v.optional(enums.AccessoryInclusion),
    // Identity of a free-text accessory child (no asset/bulkAsset): a
    // `modelCustomAccessories` key ("m:<id>") or a per-line plan.custom key.
    customAccessoryKey: v.optional(v.string()),
    pricingMode: v.optional(enums.KitPricingMode),
    description: v.optional(v.string()),
    quantity: v.optional(v.number()),
    unitPrice: v.optional(v.number()),
    pricingType: v.optional(enums.PricingType),
    duration: v.optional(v.number()),
    discount: v.optional(v.number()),
    // #1012 — how `discount` was ENTERED ($ off vs % of the line gross). The
    // number above stays the resolved flat dollar amount every money path
    // reads; this only lets a document print it back as "15%" instead of
    // "-$150.00". Absent = "$" (every pre-#1012 row; no backfill needed).
    discountMode: v.optional(enums.DiscountMode),
    // T3 (#1091, docs/designs/tax-model.md §3) — per-line tax rate override.
    // Precedence: this line's own rate wins, else the project's taxRate, else
    // the org default, else zero (same direction as the Xero account-coding
    // cascade). Absent = inherit, same as every other override field on this
    // table. Bounded 0-100 in assertLineItemFields, same range as the
    // project-level taxRate in moneyGuards.ts.
    taxRate: v.optional(v.number()),
    // Category price rollup, per-item reveal — opts THIS line back into
    // printing its own price inside a `pricingDisplay: "ROLLUP"` category.
    // Display-only and consulted ONLY in a rollup (never in an ITEMISED
    // category, where every price already prints), so a stale `true` left
    // behind by switching the category back changes nothing. A revealed line
    // is still INCLUDED in the section subtotal — see
    // src/lib/category-pricing-display.ts.
    revealPriceInRollup: v.optional(v.boolean()),
    // Group child disclosure — this member of a Project Group is listed under
    // the group's collapsed row on a client-facing document, showing its
    // description and quantity and NEVER a price (the group's bundle price is
    // the charge; a member's own figure is an internal build-up the bundle
    // supersedes). Absent = not disclosed, the pre-feature behaviour, so no
    // backfill. Consulted only for a line with a `groupId`, and only on
    // quote/invoice — a warehouse doc lists every member regardless.
    // See src/lib/group-child-disclosure.ts.
    showInGroupOnDocs: v.optional(v.boolean()),
    // "Charge as extra" (BK-E4) — this member of a Project Group bills its OWN `lineTotal` on top of the
    // group's bundle instead of riding inside it. Absent = included in the bundle (`false` is stored as an
    // absent field; no backfill). Consulted only for a line with a `groupId`. Server-owned: written only by
    // `lineItemGroupExtraWrites.setChargeAsExtraNative` (exact Undo, refused on a pricing-locked live
    // version). The one rule for what it means is convex/lib/groupExtra.ts.
    chargeAsExtra: v.optional(v.boolean()),
    lineTotal: v.optional(v.number()),
    // Revenue-allocation opt-OUT (#1249). The ONE way to say "this gear earned
    // nothing" — it takes no share of its group/kit pool (the paying gear beside
    // it splits the whole thing) and never counts toward model ROI.
    // Before #1249 that meaning was carried implicitly by `lineTotal === 0`,
    // which conflated "deliberately free" with "price not filled in yet" — the
    // far more common case inside a Project Group, where the bundle price is the
    // charge and the member prices are left blank. A $0 line now allocates by its
    // rate/cost like an unpriced "—" line; only this flag excludes.
    // Absent = included, so there is no backfill and no second representation
    // of "off" (patchNative clears the field rather than storing `false`).
    excludeFromRoi: v.optional(v.boolean()),
    allocatedRevenue: v.optional(v.number()),
    allocationBasis: v.optional(enums.AllocationBasis),
    priceBreakdown: v.optional(v.string()),
    priceOverridden: v.optional(v.boolean()),
    // True exactly when this row's unitPrice/discount were forced to $0/unset by
    // `assertLifecycleGuard`'s `defaultToZero` (an insert, merge, or snapshot-restore
    // while the project was locked with no unlock session open) — the actual CAUSE the
    // `<UnpricedBadge>` tooltip claims, instead of inferring it from "currently locked +
    // currently $0" (which false-positives on a row that's been $0 since before any lock
    // ever existed, e.g. no catalog rate configured). Cleared to `false` the moment a
    // deliberate financial write (patchNative/patchManyNative touching money, a merge
    // that keeps a real client price, or a FINANCIAL-scope snapshot restore) sets a real
    // price — server-only, never client-settable (LINE_IMMUTABLE_ON_PATCH).
    pricedUnderLock: v.optional(v.boolean()),
    overrideReason: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    groupName: v.optional(v.string()),
    categoryId: v.optional(v.string()),
    groupId: v.optional(v.string()),
    notes: v.optional(v.string()),
    isOptional: v.optional(v.boolean()),
    // Internal: not shown to or billed to the client. Stored only as `true`; off is an ABSENT field. The one
    // rule is convex/lib/internalLine.ts.
    internal: v.optional(v.literal(true)),
    status: v.optional(enums.LineItemStatus),
    checkedOutQuantity: v.optional(v.number()),
    returnedQuantity: v.optional(v.number()),
    assignedQuantity: v.optional(v.number()),
    packedQuantity: v.optional(v.number()),
    damagedQuantity: v.optional(v.number()),
    lostQuantity: v.optional(v.number()),
    // Units of this line sourced outside the fleet ("prep as custom item"):
    // they stay on the line (price/docs unchanged) but never count as stock
    // demand — read via `stockBackedQty`. Absent = 0.
    offInventoryQuantity: v.optional(v.number()),
    checkedOutAt: v.optional(v.number()),
    checkedOutById: v.optional(v.string()),
    returnedAt: v.optional(v.number()),
    returnedById: v.optional(v.string()),
    returnCondition: v.optional(enums.ReturnCondition),
    returnNotes: v.optional(v.string()),
    prepStatus: v.optional(enums.PrepStatus),
    // #1296 packing containers — widen step, same as the unit-level field
    // above; stays readable until phase 5.
    prepContainer: v.optional(v.string()),
    // Plan vs actual (D9): the PM's intended container for this WHOLE line,
    // set on the Packing tab (phase 4) before any unit exists. `prepUnit`
    // defaults a unit's `containerId` to this when the operator has no
    // container active. A split line (some units in one box, some in
    // another) is a warehouse-time act — this never disagrees with reality,
    // it just isn't consulted once units disagree with each other.
    plannedContainerId: v.optional(v.string()),
    // Reverse lookup, set ONLY on a container's own line item (the line
    // `projectContainers.lineItemId` points at) — this line's containerId is
    // NOT the container it's packed inside; it's the container it IS.
    containerId: v.optional(v.string()),
    isContainerLineItem: v.optional(v.boolean()),
    isCustomItem: v.optional(v.boolean()),
    returnStatus: v.optional(enums.ReturnStatus),
    showSubhireOnDocs: v.optional(v.boolean()),
    supplierId: v.optional(v.string()),
    subhireOrderNumber: v.optional(v.string()),
    supplierOrderId: v.optional(v.string()),
    subHireId: v.optional(v.string()),
    subHireItemId: v.optional(v.string()),
    subHireGroupId: v.optional(v.string()),
    // WS1 (#940) — Xero account-coding cascade, level 1 (per-line override — wins
    // over model/kit/category/org-default) + per-line tax-type override. Both
    // Xero-gated in the UI (line edit dialog's collapsed "Xero coding" section) and
    // resolved server-side at invoice-push time, snapshotted onto invoiceLines (an
    // issued invoice's coding never changes retroactively). See
    // convex/lib/xeroAccountCascade.ts.
    xeroAccountCode: v.optional(v.string()),
    xeroTaxType: v.optional(v.string()),
    // #1226 Phase 1 (project versioning v2) — see projectCategories' comment
    // near the CategorySlot table for the full rationale; identical treatment.
    versionId: v.optional(v.string()),
    lineageId: v.optional(v.string()),
    // #1229 Phase 3 (project versioning v2) — stamped `true` ONLY by
    // `versions.makeLiveNative`'s reality carry-over
    // (`convex/lib/versionReality.ts`) when an outgoing version's real-world
    // footprint (checked-out units, check records, maintenance links,
    // threads) has no matching line in the incoming version's plan. The same
    // structural-write allowance an on-site add gets — never client-set,
    // never priced (unitPrice: 0; nothing was ever agreed for it under the
    // new plan). Absent = planned, the pre-feature shape, no backfill.
    unplanned: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    // #1228 Phase 2 (project versioning v2) — `by_projectId` DELETED on
    // purpose (the deliberate breaking change, docs/designs/project-versioning-v2.md
    // §4.9): every plan read must go through the version-scoped family below so a
    // stray read can never silently see a non-live version's rows. See
    // convex/lib/versionScope.ts (liveRows/versionRows) and
    // scripts/version-scope-ratchet.mjs.
    .index("by_versionId", ["versionId"])
    // Lineage resolution — "the same logical row across versions" (find this
    // lineage's row inside a given version, e.g. materialize/promote/compare).
    .index("by_versionId_lineageId", ["versionId", "lineageId"])
    // Composite: max(sortOrder) for a VERSION via .order("desc").first() (1 doc)
    // instead of collecting ALL of a version's lines to reduce the max (O(N) per
    // add, O(N^2) across a bulk add). Used by nextLineSort.
    .index("by_versionId_sortOrder", ["versionId", "sortOrder"])
    // Composite: range-scan a version's lines by status (e.g. CHECKED_OUT) instead
    // of collecting ALL of a version's lines and JS-filtering. Used by
    // warehouseOps.checkInBulkTotals (the hottest status-filtered read).
    .index("by_versionId_status", ["versionId", "status"])
    // Composite: range-scan an org's CHECKED_OUT lines ORG-WIDE (no project
    // pre-selection) instead of collecting the whole org's lines and JS-filtering.
    // Used by warehouseReturns.bundle (WS5 returns station board, issue #944) —
    // capped read, see docs/exceptions.md R-9.8 (returns-board-orgwide-checkedout).
    .index("by_organizationId_status", ["organizationId", "status"])
    .index("by_modelId", ["modelId"])
    .index("by_assetId", ["assetId"])
    .index("by_bulkAssetId", ["bulkAssetId"])
    .index("by_kitId", ["kitId"])
    .index("by_parentLineItemId", ["parentLineItemId"])
    .index("by_categoryId", ["categoryId"])
    .index("by_groupId", ["groupId"])
    .index("by_checkedOutById", ["checkedOutById"])
    .index("by_returnedById", ["returnedById"])
    .index("by_supplierId", ["supplierId"])
    .index("by_supplierOrderId", ["supplierOrderId"])
    .index("by_subHireId", ["subHireId"])
    .index("by_subHireItemId", ["subHireItemId"])
    .index("by_subHireGroupId", ["subHireGroupId"])
    // Composite: range-scan an org's flagged lines (FLAGGED_FAULTY /
    // FLAGGED_TT_OVERDUE) by prepStatus instead of collecting the whole org
    // (perf-convex-efficiency-2026-06.md Finding #0b). Used by the notification
    // digest's flagged-asset scan.
    .index("by_organizationId_prepStatus", ["organizationId", "prepStatus"]),

  // ProjectLineItemUnit
  projectLineItemUnits: defineTable({
    id: v.string(),
    organizationId: v.string(),
    lineItemId: v.string(),
    ordinal: v.number(),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    parentUnitAssetId: v.optional(v.string()),
    quantity: v.optional(v.number()),
    returnedQuantity: v.optional(v.number()),
    // A bulk unit: how many of `returnedQuantity` came back MISSING (taken off the bulk asset's
    // total). Every reverse that wipes the return record restores it (`convex/lib/bulkOffStock.ts`).
    missingQuantity: v.optional(v.number()),
    // How many of `returnedQuantity` came back DAMAGED (off the total the same way). Absent = 0.
    damagedQuantity: v.optional(v.number()),
    status: v.optional(enums.LineItemStatus),
    prepStatus: v.optional(enums.PrepStatus),
    // #1296 packing containers — the widen step: `prepContainer` (a free-text
    // label, never read reliably — see the phase-0 repro) stays readable
    // until phase 5's narrow; `containerId` (a real projectContainers row) is
    // the new source of truth. Membership lives HERE, per unit, never on the
    // line — see projectContainers' schema comment.
    prepContainer: v.optional(v.string()),
    containerId: v.optional(v.string()),
    checkedOutAt: v.optional(v.number()),
    checkedOutById: v.optional(v.string()),
    returnedAt: v.optional(v.number()),
    returnedById: v.optional(v.string()),
    returnCondition: v.optional(enums.ReturnCondition),
    returnStatus: v.optional(enums.ReturnStatus),
    returnNotes: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_lineItemId", ["lineItemId"])
    .index("by_assetId", ["assetId"])
    .index("by_bulkAssetId", ["bulkAssetId"])
    .index("by_lineItemId_assetId", ["lineItemId", "assetId"])
    .index("by_lineItemId_ordinal", ["lineItemId", "ordinal"])
    .index("by_organizationId_assetId_status", ["organizationId", "assetId", "status"])
    .index("by_organizationId_bulkAssetId_status", ["organizationId", "bulkAssetId", "status"])
    .index("by_lineItemId_status", ["lineItemId", "status"])
    .index("by_containerId", ["containerId"]),

  // ProjectContainer (#1296 — packing containers). A first-class per-project
  // entity a unit is packed INTO: a road case, a tub, a pallet, a free-text
  // box. Plan row like the four versioned tables — see versionScope.ts's
  // `VersionedTableName` — so it carries versionId/lineageId and is read
  // through `versionRows`/`liveRows`, never a `by_projectId` (there isn't one;
  // scripts/version-scope-ratchet.mjs forbids it). `by_assetId`/`by_cuid` are
  // GLOBAL indexes — every reader must org-check (scripts/xtenant-bycuid-ratchet.mjs).
  projectContainers: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    versionId: v.optional(v.string()),
    lineageId: v.optional(v.string()),
    kind: enums.ContainerKind,
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    // Display name; for ASSET defaults to the asset's customName || model
    // name, editable thereafter. Identity is always the id, never this.
    label: v.string(),
    // Optional free text on the box ("Cables + power", "Client's own case"),
    // printed under the container header on the manifest (D6). A container
    // is just a box — there is no on-site destination field.
    description: v.optional(v.string()),
    // The container's own line item on the job (1:1) — created together, so
    // "any container added in the warehouse also gets added onto the job" is
    // uniform across all three kinds. See convex/projectContainersWrites.ts.
    lineItemId: v.string(),
    // Nesting (D1 — required from day one). Unbounded depth in the model;
    // documents indent one level per nesting and summaries count top-level
    // containers only.
    parentContainerId: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    // UX Phase 8 (§7b, D21) — "Seal case": when it was sealed (absent = open).
    // A PLAN lock only: a sealed case rejects planning lines into it and out of
    // it (`setPlannedContainerNative`), renaming / re-nesting / deleting it, and
    // nesting a case into it, taking one out or creating one inside it
    // (`lib/containerSeal.ts`, `CASE_SEALED`). Written only by
    // `projectContainerPlanWrites.sealNative`/`unsealNative`; the printed
    // label is what a seal vouches for. Copied with the plan (`copyPlanGraph`).
    sealedAt: v.optional(v.number()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_versionId", ["versionId"])
    .index("by_lineItemId", ["lineItemId"])
    .index("by_assetId", ["assetId"])
    .index("by_bulkAssetId", ["bulkAssetId"])
    .index("by_parentContainerId", ["parentContainerId"]),

  // LineItemMergeMap
  lineItemMergeMaps: defineTable({
    id: v.string(),
    organizationId: v.string(),
    oldLineItemId: v.string(),
    canonicalLineItemId: v.string(),
    movedUnitId: v.optional(v.string()),
    checkRecordsRepointed: v.optional(v.number()),
    serviceRepointed: v.optional(v.boolean()),
    notes: v.optional(v.string()),
    mergedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_oldLineItemId", ["oldLineItemId"])
    .index("by_canonicalLineItemId", ["canonicalLineItemId"]),

  // ProjectCategory
  projectCategories: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    name: v.string(),
    // Internal: not shown to or billed to the client. Stored only as `true`; off is an ABSENT field. The one
    // rule is convex/lib/internalLine.ts.
    internal: v.optional(v.literal(true)),
    // A short muted line under the category head ("Front of house · arrives Friday"), on the Equipment tab and
    // under the section heading on the quote / invoice. Display only. Absent = none (blank is stored as an
    // absent field, so "no subtitle" has one representation). Written only by
    // `projectCategoriesWrites.setCategorySubtitleNative` (exact Undo); bounds in convex/lib/textLine.ts.
    subtitle: v.optional(v.string()),
    // Category price rollup — `ROLLUP` prints every member line with its money
    // columns blank and ONE derived subtotal on the section header; `ITEMISED`
    // (absent = this, no backfill) is the legacy per-line pricing. Display +
    // billing-grouping only: the subtotal is always `sum(lineTotal)` over the
    // members, never a stored override, so no revenue/allocation math changes.
    // See src/lib/category-pricing-display.ts.
    pricingDisplay: v.optional(enums.CategoryPricingDisplay),
    // Xero account-coding override for this category's rolled-up invoice line
    // (convex/lib/financeSnapshot.ts's "a ROLLUP category bills as ONE line").
    // Cascade: this override -> org default. A project category has no
    // org-level equivalent to inherit from, so there is no middle level —
    // unlike projectGroups, whose own two fields this mirrors.
    xeroAccountCode: v.optional(v.string()),
    xeroTaxType: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    // #1226 Phase 1 (project versioning v2) — `versionId` names the
    // `projectVersions` row this row belongs to; `lineageId` is the stable
    // identity that survives a version swap (absent here ⇒ this row's own
    // `id`, per the backfill). #1228 Phase 2 — now the READ index: see the
    // `by_projectId` deletion note on projectLineItems above.
    versionId: v.optional(v.string()),
    lineageId: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_versionId", ["versionId"])
    .index("by_versionId_lineageId", ["versionId", "lineageId"]),

  // CategorySlot
  categorySlots: defineTable({
    id: v.string(),
    projectCategoryId: v.string(),
    sortOrder: v.number(),
    projectGroupId: v.optional(v.string()),
    subHireGroupId: v.optional(v.string()),
    // A standalone (non-grouped) top-level line item's slot — lets it share
    // ONE combined order with project/sub-hire groups inside a category
    // instead of the two structurally-separate lists this table's group-only
    // slots used to leave line items in. Only present while the line item is
    // a standalone member of `projectCategoryId` (moving into a group, or to
    // a different category, clears this slot the same way a group leaving a
    // category clears its own).
    lineItemId: v.optional(v.string()),
    // #1226 Phase 1 — see projectCategories' comment above; identical
    // treatment. This table has no organizationId/projectId of its own
    // (PARENT_JOIN via projectCategoryId), so the backfill resolves the
    // owning project through its projectCategoryId. #1228 Phase 2 — this
    // table never had a `by_projectId` index (no `projectId` column to key
    // one on) and gets NO `by_versionId` index either: every read reaches it
    // via `by_projectCategoryId`/`by_projectGroupId`/`by_lineItemId`/
    // `by_subHireGroupId` (a PARENT_JOIN off an already version-scoped
    // parent row), so `scripts/version-scope-ratchet.mjs` covers this table
    // by checking those parent-join reads carry a live-filter marker, not by
    // looking for a `by_versionId` index that would never exist here.
    versionId: v.optional(v.string()),
    lineageId: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_projectCategoryId", ["projectCategoryId"])
    .index("by_projectGroupId", ["projectGroupId"])
    .index("by_subHireGroupId", ["subHireGroupId"])
    .index("by_lineItemId", ["lineItemId"])
    .index("by_projectCategoryId_sortOrder", ["projectCategoryId", "sortOrder"]),

  // ProjectGroup
  projectGroups: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    categoryId: v.optional(v.string()),
    title: v.string(),
    // Internal: not shown to or billed to the client. Stored only as `true`; off is an ABSENT field. The one
    // rule is convex/lib/internalLine.ts.
    internal: v.optional(v.literal(true)),
    description: v.optional(v.string()),
    quantity: v.optional(v.number()),
    price: v.optional(v.number()),
    // Flat $ amount off `price × quantity` (#883) — mirrors projectLineItems.discount.
    discount: v.optional(v.number()),
    // #1012 — mirrors projectLineItems.discountMode: the ENTRY shape of the
    // discount above ($ off vs % of `price × quantity`), for document display
    // only. Absent = "$".
    discountMode: v.optional(enums.DiscountMode),
    // Category price rollup, per-item reveal — mirrors
    // projectLineItems.revealPriceInRollup for a group's own collapsed row, so
    // a priced bundle isn't the one line on the document that can't be shown
    // with its price. Display-only; consulted only inside a
    // `pricingDisplay: "ROLLUP"` category. See src/lib/category-pricing-display.ts.
    revealPriceInRollup: v.optional(v.boolean()),
    suggestedPrice: v.optional(v.number()),
    sortOrder: v.optional(v.number()),
    // Mirrors projectLineItems.pricedUnderLock — true when this group's own `price`/
    // `discount` were forced to $0/unset by `guard.defaultToZero` at create time (or a
    // FINANCIAL-scope snapshot restore), not a deliberate free group. See that field's
    // comment for the full rationale.
    pricedUnderLock: v.optional(v.boolean()),
    // WS1 (#940) — Xero account-coding override for a priced group's own
    // invoice line (convex/lib/financeSnapshot.ts's "priced groups bill as
    // ONE line"). Cascade: this override -> categoryId's category default ->
    // org default (convex/xeroPush.ts resolveGroupLineCode) -- a group isn't
    // a model/kit, so it has no level-2 equivalent in the cascade.
    xeroAccountCode: v.optional(v.string()),
    xeroTaxType: v.optional(v.string()),
    // #1226 Phase 1 — see projectCategories' comment above; identical
    // treatment. #1228 Phase 2 — now the READ index, see that same note.
    versionId: v.optional(v.string()),
    lineageId: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_versionId", ["versionId"])
    .index("by_versionId_lineageId", ["versionId", "lineageId"])
    .index("by_categoryId", ["categoryId"]),

  // ProjectManager
  projectManagers: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    userId: v.string(),
    addedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_projectId", ["projectId"])
    .index("by_userId", ["userId"])
    .index("by_projectId_userId", ["projectId", "userId"]),

  // KitRevenueAllocation — one row per MODEL in a kit (not per member asset).
  kitRevenueAllocations: defineTable({
    id: v.string(),
    organizationId: v.string(),
    kitId: v.string(),
    modelId: v.string(),
    allocationPercent: v.number(),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_kitId_modelId", ["kitId", "modelId"])
    .index("by_kitId", ["kitId"])
    .index("by_modelId", ["modelId"]),

  // ProjectModelRevenue — derived rollup, rebuilt by the allocation pass. Pure
  // cache: safe to delete and rebuild from projectLineItems at any time.
  projectModelRevenues: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    modelId: v.string(),
    allocatedRevenue: v.number(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_projectId_modelId", ["projectId", "modelId"])
    .index("by_projectId", ["projectId"])
    .index("by_modelId", ["modelId"])
    .index("by_organizationId_modelId", ["organizationId", "modelId"]),

  // GroupTemplate
  groupTemplates: defineTable({
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"]),

  // GroupTemplateItem
  groupTemplateItems: defineTable({
    id: v.string(),
    organizationId: v.string(),
    templateId: v.string(),
    modelId: v.optional(v.string()),
    kitId: v.optional(v.string()),
    quantity: v.optional(v.number()),
    sortOrder: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_templateId", ["templateId"])
    .index("by_modelId", ["modelId"])
    .index("by_kitId", ["kitId"]),

  // AssetScanLog
  assetScanLogs: defineTable({
    id: v.string(),
    organizationId: v.string(),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    kitId: v.optional(v.string()),
    projectId: v.optional(v.string()),
    action: enums.ScanAction,
    scannedById: v.string(),
    scannedAt: v.optional(v.number()),
    notes: v.optional(v.string()),
    location: v.optional(v.string()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_assetId", ["assetId"])
    .index("by_bulkAssetId", ["bulkAssetId"])
    .index("by_kitId", ["kitId"])
    .index("by_projectId", ["projectId"])
    .index("by_scannedById", ["scannedById"])
    .index("by_scannedAt", ["scannedAt"])
    .index("by_organizationId_scannedAt", ["organizationId", "scannedAt"]),

  // FileUpload
  fileUploads: defineTable({
    id: v.string(),
    organizationId: v.string(),
    fileName: v.string(),
    fileSize: v.number(),
    mimeType: v.string(),
    storageKey: v.string(),
    url: v.string(),
    thumbnailUrl: v.optional(v.string()),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    uploadedById: v.string(),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_uploadedById", ["uploadedById"])
    // Point-lookup a fileUpload by its thumbnailUrl instead of scanning the whole
    // (cross-org) table. Used by getByThumbnailUrl.
    .index("by_thumbnailUrl", ["thumbnailUrl"]),

  // ModelMedia
  modelMedia: defineTable({
    id: v.string(),
    organizationId: v.string(),
    modelId: v.string(),
    fileId: v.string(),
    type: v.optional(enums.MediaType),
    isPrimary: v.optional(v.boolean()),
    displayName: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_modelId", ["modelId"])
    .index("by_fileId", ["fileId"])
    .index("by_modelId_fileId", ["modelId", "fileId"]),

  // AssetMedia
  assetMedia: defineTable({
    id: v.string(),
    organizationId: v.string(),
    assetId: v.string(),
    fileId: v.string(),
    type: v.optional(enums.MediaType),
    isPrimary: v.optional(v.boolean()),
    displayName: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_assetId", ["assetId"])
    .index("by_fileId", ["fileId"])
    .index("by_assetId_fileId", ["assetId", "fileId"])
    // Hand-added (not emitted by the CRUD generator, R-9.8/#901): narrows
    // registryPhotos' org-wide primary-photo scan to just the isPrimary rows —
    // `isPrimary` is a plain boolean (no "default when absent" semantics, unlike
    // status/date fields elsewhere), so an exact-match index is safe here.
    .index("by_organizationId_isPrimary", ["organizationId", "isPrimary"]),

  // KitMedia
  kitMedia: defineTable({
    id: v.string(),
    organizationId: v.string(),
    kitId: v.string(),
    fileId: v.string(),
    type: v.optional(enums.MediaType),
    isPrimary: v.optional(v.boolean()),
    displayName: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_kitId", ["kitId"])
    .index("by_fileId", ["fileId"])
    .index("by_kitId_fileId", ["kitId", "fileId"]),

  // ProjectMedia
  projectMedia: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    fileId: v.string(),
    type: v.optional(enums.ProjectMediaType),
    displayName: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_projectId", ["projectId"])
    .index("by_fileId", ["fileId"])
    .index("by_projectId_fileId", ["projectId", "fileId"]),

  // JobTypes — an org's job type list (Settings → Job types). Holds ONLY what differs from the
  // built-in defaults in `convex/lib/jobTypes.ts`: a built-in key = that type renamed and/or removed,
  // any other key = a type the org added. Absent = the built-in default (no seeding, no backfill).
  // A job stores the KEY; "remove" is `archived: true` (jobs that have it keep it). One writer:
  // `convex/jobTypes.ts`, each write with an exact ids-only Undo.
  jobTypes: defineTable({
    organizationId: v.string(),
    key: v.string(),
    label: v.optional(v.string()),
    archived: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_key", ["organizationId", "key"]),

  // JobTypePaperwork — the file categories a job TYPE requires before it is
  // paperwork-ready (owner decision 2026-12-02). One row per (org, type) that
  // has a list; an absent row = no requirement. The readiness row on the job's
  // Overview is DERIVED from this list against the job's Files (never stored).
  jobTypePaperwork: defineTable({
    organizationId: v.string(),
    projectType: enums.ProjectType,
    categories: v.array(enums.ProjectMediaType),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_projectType", ["organizationId", "projectType"]),

  // ClientMedia
  clientMedia: defineTable({
    id: v.string(),
    organizationId: v.string(),
    clientId: v.string(),
    fileId: v.string(),
    type: v.optional(enums.MediaType),
    displayName: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_fileId", ["fileId"])
    .index("by_clientId_fileId", ["clientId", "fileId"])
    .index("by_clientId", ["clientId"]),

  // LocationMedia
  locationMedia: defineTable({
    id: v.string(),
    organizationId: v.string(),
    locationId: v.string(),
    fileId: v.string(),
    type: v.optional(enums.MediaType),
    displayName: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_locationId", ["locationId"])
    .index("by_fileId", ["fileId"])
    .index("by_locationId_fileId", ["locationId", "fileId"]),

  // SubHireMedia
  subHireMedia: defineTable({
    id: v.string(),
    organizationId: v.string(),
    subHireId: v.string(),
    fileId: v.string(),
    type: v.optional(enums.MediaType),
    displayName: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_subHireId", ["subHireId"])
    .index("by_fileId", ["fileId"])
    .index("by_subHireId_fileId", ["subHireId", "fileId"]),

  // TestProfile
  testProfiles: defineTable({
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    equipmentClass: v.optional(enums.EquipmentClass),
    applianceType: v.optional(enums.ApplianceType),
    visualChecks: v.any(),
    electricalTests: v.any(),
    thresholds: v.any(),
    requiresSubTests: v.optional(v.boolean()),
    defaultSubTestCount: v.optional(v.number()),
    subTestLabel: v.optional(v.string()),
    isDefault: v.optional(v.boolean()),
    isActive: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_name", ["organizationId", "name"])
    .index("by_organizationId_isActive", ["organizationId", "isActive"])
    .index("by_organizationId_equipmentClass_applianceType", ["organizationId", "equipmentClass", "applianceType"]),

  // TestTagAsset
  testTagAssets: defineTable({
    id: v.string(),
    organizationId: v.string(),
    testTagId: v.string(),
    description: v.string(),
    equipmentClass: v.optional(enums.EquipmentClass),
    applianceType: v.optional(enums.ApplianceType),
    make: v.optional(v.string()),
    modelName: v.optional(v.string()),
    serialNumber: v.optional(v.string()),
    location: v.optional(v.string()),
    testIntervalMonths: v.optional(v.number()),
    status: v.optional(enums.TestTagStatus),
    lastTestDate: v.optional(v.number()),
    nextDueDate: v.optional(v.number()),
    notes: v.optional(v.string()),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    testProfileId: v.optional(v.string()),
    outletCount: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_assetId", ["assetId"])
    .index("by_bulkAssetId", ["bulkAssetId"])
    .index("by_testProfileId", ["testProfileId"])
    .index("by_organizationId_testTagId", ["organizationId", "testTagId"])
    .index("by_organizationId_status", ["organizationId", "status"])
    .index("by_organizationId_nextDueDate", ["organizationId", "nextDueDate"])
    .index("by_organizationId_assetId", ["organizationId", "assetId"])
    .index("by_organizationId_bulkAssetId", ["organizationId", "bulkAssetId"]),

  // TestTagRecord
  testTagRecords: defineTable({
    id: v.string(),
    organizationId: v.string(),
    testTagAssetId: v.string(),
    testProfileId: v.optional(v.string()),
    testDate: v.number(),
    testedById: v.string(),
    testerName: v.string(),
    result: v.optional(enums.TestResult),
    visualInspectionResult: v.optional(enums.TestResult),
    visualCordCondition: v.optional(v.boolean()),
    visualPlugCondition: v.optional(v.boolean()),
    visualHousingCondition: v.optional(v.boolean()),
    visualSwitchCondition: v.optional(v.boolean()),
    visualVentsUnobstructed: v.optional(v.boolean()),
    visualCordGrip: v.optional(v.boolean()),
    visualEarthPin: v.optional(v.boolean()),
    visualMarkingsLegible: v.optional(v.boolean()),
    visualNoModifications: v.optional(v.boolean()),
    visualNotes: v.optional(v.string()),
    equipmentClassTested: v.optional(enums.EquipmentClass),
    testMethod: v.optional(enums.TestMethod),
    earthContinuityResult: v.optional(enums.TestResult),
    earthContinuityReading: v.optional(v.number()),
    insulationResult: v.optional(enums.TestResult),
    insulationReading: v.optional(v.number()),
    insulationTestVoltage: v.optional(v.number()),
    leakageCurrentResult: v.optional(enums.TestResult),
    leakageCurrentReading: v.optional(v.number()),
    polarityResult: v.optional(enums.TestResult),
    rcdTripTimeResult: v.optional(enums.TestResult),
    rcdTripTimeReading: v.optional(v.number()),
    // Phase 16 (owner-approved 2026-11-21, Q1): three tests that were entered and
    // decided pass/fail but were never stored. Each is stored with its OWN verdict,
    // never the overall result. Absent on every pre-Phase-16 row = "not recorded".
    rcdTripCurrentResult: v.optional(enums.TestResult),
    rcdTripCurrentReading: v.optional(v.number()),
    rcdPushButtonResult: v.optional(enums.TestResult),
    microwaveLeakageResult: v.optional(enums.TestResult),
    microwaveLeakageReading: v.optional(v.number()),
    functionalTestResult: v.optional(enums.TestResult),
    functionalTestNotes: v.optional(v.string()),
    failureAction: v.optional(enums.FailureAction),
    failureNotes: v.optional(v.string()),
    nextDueDate: v.number(),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_testTagAssetId", ["testTagAssetId"])
    .index("by_testProfileId", ["testProfileId"])
    .index("by_testedById", ["testedById"])
    .index("by_organizationId_testTagAssetId", ["organizationId", "testTagAssetId"])
    .index("by_organizationId_testDate", ["organizationId", "testDate"]),

  // SubTestRecord
  subTestRecords: defineTable({
    id: v.string(),
    testTagRecordId: v.string(),
    label: v.string(),
    sortOrder: v.optional(v.number()),
    result: v.optional(enums.TestResult),
    earthContinuityResult: v.optional(enums.TestResult),
    earthContinuityReading: v.optional(v.number()),
    insulationResult: v.optional(enums.TestResult),
    insulationReading: v.optional(v.number()),
    leakageCurrentResult: v.optional(enums.TestResult),
    leakageCurrentReading: v.optional(v.number()),
    polarityResult: v.optional(enums.TestResult),
    notes: v.optional(v.string()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_testTagRecordId", ["testTagRecordId"])
    .index("by_testTagRecordId_sortOrder", ["testTagRecordId", "sortOrder"]),

  // TwoFactor
  twoFactors: defineTable({
    id: v.string(),
    secret: v.string(),
    backupCodes: v.string(),
    userId: v.string(),
  })
    .index("by_cuid", ["id"])
    .index("by_userId", ["userId"]),

  // BackupCode
  backupCodes: defineTable({
    id: v.string(),
    code: v.string(),
    used: v.optional(v.boolean()),
    userId: v.string(),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_userId", ["userId"]),

  // Passkey
  passkeys: defineTable({
    id: v.string(),
    name: v.optional(v.string()),
    publicKey: v.string(),
    userId: v.string(),
    credentialID: v.string(),
    counter: v.number(),
    deviceType: v.string(),
    backedUp: v.boolean(),
    transports: v.optional(v.string()),
    aaguid: v.optional(v.string()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_userId", ["userId"])
    .index("by_credentialID", ["credentialID"]),

  // SystemFlags — a platform-global SINGLETON emergency brake for the
  // browser-direct mutation surface (Phase 3). `writesDisabled` (or a domain in
  // `disabledDomains`) makes `assertWritesEnabled` (convex/lib/writeGuard.ts) throw,
  // so a runaway/abusive client can be cut off instantly without a redeploy. Read
  // inline by the guard; flipped by the SERVICE-gated `systemFlags.setWrites`.
  systemFlags: defineTable({
    writesDisabled: v.optional(v.boolean()),
    disabledReason: v.optional(v.string()),
    disabledDomains: v.optional(v.array(v.string())),
    updatedAt: v.optional(v.number()),
  }),

  // OrgSettings — per-org BUSINESS settings, migrated OFF the Better Auth
  // `organizations` row (Phase 1 source-of-truth inversion). The `settings`
  // field is the JSON blob that used to live in `organization.metadata`
  // (OrgSettings TS shape: branding, testTag, sso, asset-tag + project-number
  // config, ical, currency/tax labels, …). Three fields are denormalised out of
  // the blob for indexed / standalone reads:
  //   - defaultTaxRate  — read standalone by line-item tax resolution
  //   - apiKillSwitchAt — the API kill-switch timestamp (ms)
  //   - icalToken       — SET ONLY WHILE the feed is ENABLED, so a by_icalToken
  //                       hit means "valid + live" without parsing the blob.
  // One row per org (by_organizationId). See FEATUREDOCS/54.
  orgSettings: defineTable({
    organizationId: v.string(),
    settings: v.optional(v.string()), // JSON string of the OrgSettings blob
    defaultTaxRate: v.optional(v.number()),
    apiKillSwitchAt: v.optional(v.number()),
    icalToken: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_icalToken", ["icalToken"]),

  // SiteSettings
  siteSettings: defineTable({
    id: v.string(),
    platformName: v.optional(v.string()),
    platformIcon: v.optional(v.string()),
    platformLogo: v.optional(v.string()),
    registrationPolicy: v.optional(v.string()),
    twoFactorGlobalPolicy: v.optional(v.string()),
    defaultCurrency: v.optional(v.string()),
    defaultTaxRate: v.optional(v.number()),
    allowOrgCreation: v.optional(v.boolean()),
    // Phase B (#1067, B3/#1095, D6). The signup code itself — NEVER add this
    // (or orgCreationCodeEnabled) to SiteSettingsRow/mapDoc
    // (src/lib/site-settings-read.ts): that function feeds public routes and
    // usePlatformBranding(). Read only through src/lib/org-creation-gate.ts.
    orgCreationCode: v.optional(v.string()),
    orgCreationCodeEnabled: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"]),

  // ActivityLog
  activityLogs: defineTable({
    id: v.string(),
    organizationId: v.string(),
    action: v.string(),
    entityType: v.string(),
    entityId: v.string(),
    entityName: v.string(),
    userId: v.optional(v.string()),
    userName: v.string(),
    summary: v.string(),
    details: v.optional(v.any()),
    metadata: v.optional(v.any()),
    projectId: v.optional(v.string()),
    assetId: v.optional(v.string()),
    kitId: v.optional(v.string()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_userId", ["userId"])
    .index("by_organizationId_createdAt", ["organizationId", "createdAt"])
    .index("by_organizationId_entityType", ["organizationId", "entityType"])
    .index("by_organizationId_userId", ["organizationId", "userId"])
    .index("by_organizationId_projectId", ["organizationId", "projectId"])
    .index("by_organizationId_assetId", ["organizationId", "assetId"])
    .index("by_organizationId_entityType_entityId", ["organizationId", "entityType", "entityId"]),

  // CrewMember
  crewMembers: defineTable({
    id: v.string(),
    organizationId: v.string(),
    firstName: v.string(),
    lastName: v.string(),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    image: v.optional(v.string()),
    userId: v.optional(v.string()),
    type: v.optional(enums.CrewMemberType),
    status: v.optional(enums.CrewMemberStatus),
    department: v.optional(v.string()),
    defaultDayRate: v.optional(v.number()),
    defaultHourlyRate: v.optional(v.number()),
    overtimeMultiplier: v.optional(v.number()),
    currency: v.optional(v.string()),
    address: v.optional(v.string()),
    addressLatitude: v.optional(v.number()),
    addressLongitude: v.optional(v.number()),
    emergencyContactName: v.optional(v.string()),
    emergencyContactPhone: v.optional(v.string()),
    dateOfBirth: v.optional(v.number()),
    abnOrGst: v.optional(v.string()),
    notes: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    icalEnabled: v.optional(v.boolean()),
    icalToken: v.optional(v.string()),
    // Per-member opt-in: also emit PENDING/OFFERED assignments on the iCal feed
    // (as STATUS:TENTATIVE) instead of only CONFIRMED/ACCEPTED. Default false —
    // absent means "confirmed only", matching every pre-existing row.
    icalIncludeTentative: v.optional(v.boolean()),
    crewRoleId: v.optional(v.string()),
    // Phase C: the member↔skill m2m (_CrewMemberToCrewSkill, never mutated in-app)
    // is represented as a skillId array on the member doc (backfilled from Prisma).
    skillIds: v.optional(v.array(v.string())),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_userId", ["userId"])
    .index("by_crewRoleId", ["crewRoleId"])
    .index("by_icalToken", ["icalToken"])
    .index("by_organizationId_email", ["organizationId", "email"])
    .index("by_organizationId_status", ["organizationId", "status"]),

  // CrewRole
  crewRoles: defineTable({
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    department: v.optional(v.string()),
    color: v.optional(v.string()),
    defaultRate: v.optional(v.number()),
    rateType: v.optional(enums.CrewRateType),
    // Client-facing charge rate for this role (WS10 #949) — same `rateType` unit as
    // `defaultRate` (one rateType per role governs both the cost AND charge cascades).
    // null/absent = no auto-pricing for this role (margin hidden, not a fake 0%/-100%).
    chargeRate: v.optional(v.number()),
    sortOrder: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_name", ["organizationId", "name"]),

  // CrewSkill
  crewSkills: defineTable({
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    category: v.optional(v.string()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_name", ["organizationId", "name"]),

  // CrewAssignment
  crewAssignments: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    crewMemberId: v.string(),
    crewRoleId: v.optional(v.string()),
    status: v.optional(enums.AssignmentStatus),
    phase: v.optional(enums.ProjectPhase),
    isProjectManager: v.optional(v.boolean()),
    // "Preferred crew for this job" (Logistics crew rows' `preferred` tag). Set only by
    // `crewAssignmentsWrites.setPreferredNative`; absent = not preferred (`false` is never stored, so
    // there is one representation). It is NOT the person's PREFERRED availability block: that is a
    // different, derived fact about a day, read from `crewAvailability`.
    preferred: v.optional(v.boolean()),
    startDate: v.optional(v.number()),
    startTime: v.optional(v.string()),
    endDate: v.optional(v.number()),
    endTime: v.optional(v.string()),
    rateOverride: v.optional(v.number()),
    rateType: v.optional(enums.CrewRateType),
    estimatedHours: v.optional(v.number()),
    estimatedCost: v.optional(v.number()),
    notes: v.optional(v.string()),
    internalNotes: v.optional(v.string()),
    responseToken: v.optional(v.string()),
    offeredAt: v.optional(v.number()),
    respondedAt: v.optional(v.number()),
    responseNote: v.optional(v.string()),
    confirmedAt: v.optional(v.number()),
    confirmedById: v.optional(v.string()),
    serviceId: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_projectId", ["projectId"])
    .index("by_crewMemberId", ["crewMemberId"])
    .index("by_crewRoleId", ["crewRoleId"])
    .index("by_confirmedById", ["confirmedById"])
    .index("by_serviceId", ["serviceId"])
    .index("by_responseToken", ["responseToken"])
    .index("by_crewMemberId_startDate", ["crewMemberId", "startDate"])
    .index("by_crewMemberId_startDate_endDate", ["crewMemberId", "startDate", "endDate"])
    .index("by_organizationId_status", ["organizationId", "status"])
    // WS3 (#942) — range-scan an org's assignments by `startDate` for the
    // Overbookings & Gaps board's "unconfirmed crew" section (bounded
    // [MIN_TS, rangeEnd] scan). The existing `by_crewMemberId_startDate*`
    // indexes are member-scoped only; this is the org-wide equivalent R-9.8 needs.
    .index("by_organizationId_startDate", ["organizationId", "startDate"]),

  // CrewShift
  crewShifts: defineTable({
    id: v.string(),
    assignmentId: v.string(),
    date: v.number(),
    callTime: v.optional(v.string()),
    endTime: v.optional(v.string()),
    breakMinutes: v.optional(v.number()),
    location: v.optional(v.string()),
    notes: v.optional(v.string()),
    status: v.optional(enums.ShiftStatus),
  })
    .index("by_cuid", ["id"])
    .index("by_assignmentId", ["assignmentId"])
    .index("by_assignmentId_date", ["assignmentId", "date"]),

  // CrewAvailability
  crewAvailabilities: defineTable({
    id: v.string(),
    crewMemberId: v.string(),
    startDate: v.number(),
    endDate: v.number(),
    type: v.optional(enums.AvailabilityType),
    reason: v.optional(v.string()),
    isAllDay: v.optional(v.boolean()),
    startTime: v.optional(v.string()),
    endTime: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    organizationId: v.optional(v.string()),
  })
    .index("by_cuid", ["id"])
    .index("by_crewMemberId", ["crewMemberId"])
    .index("by_crewMemberId_startDate_endDate", ["crewMemberId", "startDate", "endDate"])
    .index("by_organizationId", ["organizationId"]),

  // CrewTimeEntry
  crewTimeEntries: defineTable({
    id: v.string(),
    organizationId: v.string(),
    assignmentId: v.optional(v.string()),
    crewMemberId: v.string(),
    description: v.optional(v.string()),
    date: v.number(),
    startTime: v.string(),
    endTime: v.string(),
    breakMinutes: v.optional(v.number()),
    totalHours: v.optional(v.number()),
    status: v.optional(enums.TimeEntryStatus),
    approvedById: v.optional(v.string()),
    approvedAt: v.optional(v.number()),
    notes: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    // Work-layer Phase 4 (#1246, design doc §8.2 "Estimate · logged"). Read-side
    // only — nothing about the approval/dispute/export lifecycle changes.
    // Absent on every pre-#1246 row; no backfill. When set, an APPROVED entry
    // counts as "logged" time against that `projectTasks` row (a crew-assigned
    // work item), so its peek can show minutes actually worked without a
    // second, hand-maintained time-tracking source (R-3.1).
    workItemId: v.optional(v.string()),
    // UX Phase 15 (D47, owner-approved 2026-11-21) — why a manager QUERIED this
    // entry (UI word `Query`; the status enum stays `DISPUTED`). Written only by
    // `crewTimeEntriesWrites.queryNative`, cleared by submit/approve. Kept apart
    // from `notes`, which is the crew member's own text. Absent on every older
    // row; no backfill.
    queryReason: v.optional(v.string()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_assignmentId", ["assignmentId"])
    .index("by_crewMemberId", ["crewMemberId"])
    .index("by_approvedById", ["approvedById"])
    .index("by_crewMemberId_date", ["crewMemberId", "date"])
    .index("by_organizationId_status", ["organizationId", "status"])
    .index("by_workItemId", ["workItemId"]),

  // ProjectService
  projectServices: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    type: enums.ServiceType,
    title: v.string(),
    description: v.optional(v.string()),
    notes: v.optional(v.string()),
    date: v.optional(v.number()),
    endDate: v.optional(v.number()),
    startTime: v.optional(v.string()),
    endTime: v.optional(v.string()),
    scheduledTime: v.optional(v.string()),
    estimatedDuration: v.optional(v.number()),
    address: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    status: v.optional(enums.ServiceStatus),
    showOnDocuments: v.optional(v.boolean()),
    billableToClient: v.optional(v.boolean()),
    unitPrice: v.optional(v.number()),
    quantity: v.optional(v.number()),
    pricingType: v.optional(enums.PricingType),
    duration: v.optional(v.number()),
    discount: v.optional(v.number()),
    lineTotal: v.optional(v.number()),
    costTotal: v.optional(v.number()),
    // Charge-side auto-pricing (WS10 #949). `chargeRateOverride` overrides the PER-
    // ASSIGNMENT charge-rate cascade for this service's crew (cascade:
    // chargeRateOverride -> role.chargeRate -> null); `crewChargeTotal` is the
    // resulting sum (convex/lib/serviceCost.ts recalcServiceChargeFromCrew), the
    // charge-side twin of `costTotal`. Deliberately NOT named `chargeTotal` — that
    // name is already used (project-service-read.ts / project-services.ts) for the
    // AGGREGATE "sum of lineTotal across services" concept, a different quantity
    // (post-discount, post-manual-override) than this pre-discount per-service input.
    chargeRateOverride: v.optional(v.number()),
    crewChargeTotal: v.optional(v.number()),
    taxable: v.optional(v.boolean()),
    lineItemId: v.optional(v.string()),
    vehicleDescription: v.optional(v.string()),
    numberOfTrips: v.optional(v.number()),
    // Client pick up / drop off (UX 5b): the client moves the gear themselves, at
    // our counter. Contact + their vehicle (vehicle and rego, one line). All
    // optional, additive, no backfill. `address` is the counter, snapshotted at create.
    clientContactName: v.optional(v.string()),
    clientContactPhone: v.optional(v.string()),
    clientVehicle: v.optional(v.string()),
    crewCountRequired: v.optional(v.number()),
    crewRoleId: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    // WS1 (#940) — Xero account-coding for services. `xeroAccountCode` overrides the
    // per-service-type org default (labour / delivery-transport / misc — integration
    // settings mapping); `xeroTaxType` mirrors the line-level tax override. Both
    // Xero-gated. See convex/lib/xeroAccountCascade.ts resolveServiceAccountCode.
    xeroAccountCode: v.optional(v.string()),
    xeroTaxType: v.optional(v.string()),
    // #1226 Phase 1 (project versioning v2) — see projectCategories' comment
    // near the CategorySlot table for the full rationale; identical
    // treatment. #1228 Phase 2 — now the READ index, see that same note.
    versionId: v.optional(v.string()),
    lineageId: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_versionId", ["versionId"])
    .index("by_versionId_lineageId", ["versionId", "lineageId"])
    .index("by_lineItemId", ["lineItemId"])
    .index("by_crewRoleId", ["crewRoleId"])
    .index("by_versionId_type", ["versionId", "type"])
    .index("by_versionId_date", ["versionId", "date"])
    // WS3 (#942) — range-scan an org's services by `date` for the Overbookings &
    // Gaps board's "services missing crew" section (bounded [MIN_TS, rangeEnd]
    // scan, the dashboardStats.ts MIN_TS idiom). `by_projectId_date` only serves a
    // single-project scan; this is the org-wide equivalent R-9.8 needs.
    .index("by_organizationId_date", ["organizationId", "date"]),

  // Quote revision (WS1 #940, reworked by #986). ONE row per
  // `(projectId, projects.revision)` — `version` IS the revision the row was cut
  // from, never an independent counter. `snapshot` is a JSON blob (lines +
  // totals) frozen at SEND time; `snapshotId` points at the `projectSnapshots`
  // row capturing the whole entity state for the same revision.
  //
  // State machine (convex/quotesWrites.ts): DRAFT ─send→ SENT ─accept→ ACCEPTED,
  // ─decline→ DECLINED, ─recall→ DRAFT; the previous SENT/ACCEPTED row flips to
  // SUPERSEDED only when the NEXT revision actually sends (never on draft), so
  // there is always exactly one row representing "what the client currently
  // has". EXPIRED is DERIVED on read (validUntil < now && SENT) — never stored,
  // no cron, no clock skew (convex/lib/quoteState.ts).
  //
  // `publishedAt`/`publishedById` are the DEPRECATED pre-#986 names, kept
  // declared until `backfillQuoteRevisions.ts` confirms zero remaining rows
  // carry them (schema-validation precedent: FEATUREDOCS/66 `depositPercent`).
  // `pdfFileId` links the stored immutable artifact (a Convex `_storage` id): the
  // PDF is rendered ONCE at send and the bytes kept, so re-downloading a sent
  // revision can never produce a different document from the one the client is
  // holding (#987). Written once and never overwritten while attached — see
  // convex/financeArtifacts.ts. A SUPERSEDED revision (a different row) KEEPS its
  // artifact untouched. Recalling the SAME revision is the one case that moves
  // `pdfFileId` — see `recalledPdfFileIds` below.
  quotes: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    version: v.number(),
    status: enums.QuoteStatus,
    snapshot: v.any(),
    pdfFileId: v.optional(v.string()),
    // Recall clears `pdfFileId` (so the next send is forced through a real
    // render instead of hitting the "already attached" guard) but never
    // discards the bytes: whatever was attached at recall time is pushed here
    // first. Never read by the download route today — it exists so a
    // pre-recall artifact a client may already hold is never truly lost, in
    // the same spirit as "nothing deletes one" above. #1027/#1031.
    recalledPdfFileIds: v.optional(v.array(v.string())),
    snapshotId: v.optional(v.string()),
    // #1233 (Phase 6, "Project versioning v2") — the REAL `projectVersions`
    // row this revision's snapshot/lines were built from. Absent on every
    // pre-#1233 row (the OLDER `projects.revision`/`liveRevision` program,
    // FEATUREDOCS/70, had no concept of the newer `projectVersions` table at
    // all) — readers that need "does this target the live version" treat a
    // missing `versionId` as the live version, which was always true by
    // construction of the old system. Stamped by `sendNative` on every send
    // (new row or reused-on-resend), never by `newVersionNative` (which only
    // opens a DRAFT — the versionId is decided at SEND time, in case the
    // project's `liveVersionId` moved between draft and send). See
    // `convex/versions.ts`'s ASCII diagram for the full version x quote state
    // machine.
    versionId: v.optional(v.string()),
    // #1085 — optional internal name for the version ("with LED wall", "client's
    // budget option"), settable via `saveVersionNative`. Never affects behaviour
    // or numbering. Internal by default (bounded ≤60 chars server-side via
    // `fieldGuards.ts`, mirroring the Zod bound) — printed on the quote PDF
    // header only when `labelOnDocument` is set (stamped at send, Phase 4 —
    // not yet consumed by the render pipeline in this phase).
    label: v.optional(v.string()),
    labelOnDocument: v.optional(v.boolean()),
    // Stamped at send: print the project's services as ONE combined "Services"
    // line instead of one row per service. Presentation only — totals are the same.
    combineServices: v.optional(v.boolean()),
    // Send (the freeze moment)
    quoteDate: v.optional(v.number()),
    validUntil: v.optional(v.number()),
    validityDays: v.optional(v.number()),
    recipientContactId: v.optional(v.string()),
    notes: v.optional(v.string()),
    sentAt: v.optional(v.number()),
    sentById: v.optional(v.string()),
    // Outcome
    acceptedAt: v.optional(v.number()),
    acceptedById: v.optional(v.string()),
    acceptanceRef: v.optional(v.string()),
    declinedAt: v.optional(v.number()),
    declinedById: v.optional(v.string()),
    declineReason: v.optional(v.string()),
    // A human dismissed this EXPIRED quote from the org Finance board (it also
    // drops off by itself a week after `validUntil`). Display-only — never
    // changes the quote's status; see `financeOrg.ts`.
    expiredAcknowledgedAt: v.optional(v.number()),
    // Recall (un-send; the artifact is retained, never deleted)
    recalledAt: v.optional(v.number()),
    recalledById: v.optional(v.string()),
    recallReason: v.optional(v.string()),
    supersededByQuoteId: v.optional(v.string()),
    // DEPRECATED (#1230, Phase 4 of "Project versioning v2") — Protect (#1030)
    // was a soft lock independent of status; #1229 Phase 3 already removed the
    // only mutation that could SET/CLEAR it, and Phase 4 removes the checks
    // against it too (`correctQuoteNative`/`unacceptNative` deleted;
    // `recallNative`/`deleteRecalledNative` no longer read it). Kept optional
    // here — never read or written by any code path — only because a real
    // pre-#1230 row may already have `protected: true` stored, and Convex
    // rejects a schema push that drops a field an existing document still
    // carries (same precedent as `projects.depositPercent` above).
    protected: v.optional(v.boolean()),
    protectedAt: v.optional(v.number()),
    protectedById: v.optional(v.string()),
    // DEPRECATED (#1230) — Correction (#1031) was an audited in-place fix to
    // quoteDate/validUntil; `correctQuoteNative` (its only writer) is deleted
    // in Phase 4. Kept optional for the same reason as `protected` above.
    correctedAt: v.optional(v.number()),
    correctedById: v.optional(v.string()),
    // DEPRECATED (pre-#986) — backfilled into sentAt/sentById.
    publishedAt: v.optional(v.number()),
    publishedById: v.optional(v.string()),
    createdById: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_projectId", ["projectId"])
    // The uniqueness guard for "exactly one quote row per (projectId, revision)"
    // — still load-bearing for the OLDER live-version revision-number lineage
    // (`newVersionNative`'s draft-cutting flow is unchanged by #1233).
    .index("by_projectId_version", ["projectId", "version"])
    .index("by_projectId_status", ["projectId", "status"])
    .index("by_organizationId_status", ["organizationId", "status"])
    // #1233 — the per-`projectVersions`-row addressing key: "the quote (if
    // any) currently targeting THIS version". `versionId` is a GLOBAL value
    // (not itself org-scoped), so every reader still org-checks the row, same
    // as every other `by_projectId_*` index here.
    .index("by_projectId_versionId", ["projectId", "versionId"]),

  // Invoice (WS1 #940) — Flow owns generation + numbering, Xero owns the ledger.
  // `invoiceNumber` is null until ISSUED (numbered at issue time via the shared
  // projectNumberSequences engine, namespaced scopeKey "INV:<period>" — see
  // convex/invoicesWrites.ts issueNative). Immutable once ISSUED: edits are a VOID
  // + reissue, or a CREDIT invoice — never an in-place patch of issued amounts.
  // `paymentStatus` mirrors SubHirePaymentStatus's vocabulary and is written ONLY
  // by the Xero payment-status poll (phase 2), never by the client.
  //
  // `pdfFileId` (#987) is the stored immutable artifact rendered at ISSUE time —
  // the row was already immutable once ISSUED, but until Phase B the DOCUMENT was
  // re-rendered from live project state on every click, so the guarantee stopped
  // at the database boundary. Written once, never overwritten
  // (convex/financeArtifacts.ts).
  invoices: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    clientId: v.string(),
    kind: enums.InvoiceKind,
    status: enums.InvoiceStatus,
    paymentStatus: v.optional(enums.InvoicePaymentStatus),
    invoiceNumber: v.optional(v.string()),
    issuedAt: v.optional(v.number()),
    issuedById: v.optional(v.string()),
    // User-chosen date printed on the PDF (#989) — distinct from `issuedAt`,
    // the system audit timestamp of when the mutation ran. Stamped at issue,
    // normalised to the org's calendar day like a quote's `quoteDate`.
    invoiceDate: v.optional(v.number()),
    dueDate: v.optional(v.number()),
    // #1080/#1097 — the project's `liveRevision` at the moment this invoice was
    // CREATE'd, stamped once and never updated (an invoice belongs to the
    // version that produced its figures, even after a later promote moves the
    // project's live version elsewhere). No index — invoices are already loaded
    // per project via `by_organizationId_projectId` and filtered in memory; the
    // volume is a handful of rows per project. Absent on every pre-#1097 row
    // (best-effort backfilled, `backfillInvoiceSourceRevision.ts`) and on any
    // row the backfill hasn't reached — those render with no version chip,
    // which is accurate: we genuinely don't know which version produced them.
    sourceRevision: v.optional(v.number()),
    pdfFileId: v.optional(v.string()),
    // Money snapshot, frozen at create/issue time (never recomputed from live
    // project pricing after issue — R-9.3 "server is the authority", but the
    // authoritative moment is issue, not "whenever read").
    subtotal: v.number(),
    taxAmount: v.number(),
    total: v.number(),
    // % of the tax-inclusive project total this DEPOSIT invoice represents
    // (informational snapshot of the client profile % used at creation time).
    // Set only when depositMode is "%" (or omitted) — mutually exclusive with
    // depositAmount, same "one authoritative entered figure" rule as discountMode.
    depositPercent: v.optional(v.number()),
    // How a DEPOSIT invoice's amount was entered (#1055). Absent = "%", the only
    // mode that existed before this field — see validators.ts InvoiceDepositMode.
    depositMode: v.optional(enums.InvoiceDepositMode),
    // The entered dollar figure when depositMode is "$" — `total` is still the one
    // authoritative resolved amount either way (R-9.3).
    depositAmount: v.optional(v.number()),
    // Derived sum of this invoice's non-voided `payments` rows (#1055), patched by
    // paymentsWrites.ts recordNative/voidNative in the same transaction as the
    // payment write — never hand-typed. Absent = 0. balanceRemaining is NOT stored;
    // it's `total - (amountPaid ?? 0)`, computed wherever displayed.
    amountPaid: v.optional(v.number()),
    notes: v.optional(v.string()),
    // A CREDIT invoice's back-reference to the invoice it credits.
    creditForInvoiceId: v.optional(v.string()),
    voidedAt: v.optional(v.number()),
    voidedById: v.optional(v.string()),
    voidReason: v.optional(v.string()),
    // Xero push state (src/server/xero.ts pushInvoiceToXero).
    xeroInvoiceId: v.optional(v.string()),
    xeroSyncStatus: v.optional(enums.XeroSyncStatus),
    lastSyncError: v.optional(v.string()),
    // Xero payment sync (Xero payment sync, FEATUREDOCS/66) — the
    // invoice-level truth read back from Xero, which owns reconciliation:
    // Xero's own Status (DRAFT/SUBMITTED/AUTHORISED/PAID/VOIDED/DELETED) and
    // its AmountPaid/AmountCredited/AmountDue. `paymentsWrites`'s recompute
    // folds these into `paymentStatus`, so an invoice paid or credited in Xero
    // reads as settled in Flow without a hand-entered payment.
    xeroStatus: v.optional(v.string()),
    xeroAmountPaid: v.optional(v.number()),
    xeroAmountCredited: v.optional(v.number()),
    xeroAmountDue: v.optional(v.number()),
    xeroCheckedAt: v.optional(v.number()),
    createdById: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_projectId", ["projectId"])
    .index("by_clientId", ["clientId"])
    .index("by_organizationId_status", ["organizationId", "status"])
    .index("by_organizationId_projectId", ["organizationId", "projectId"])
    // Collision guard for the issue-time numbering allocation (belt-and-braces
    // alongside the serializable counter — mirrors projects.by_organizationId_projectNumber).
    .index("by_organizationId_invoiceNumber", ["organizationId", "invoiceNumber"]),

  // InvoiceLine (WS1 #940) — snapshot rows under an invoice. PARENT_JOIN for
  // org-export purposes (no organizationId column — joined via invoiceId into an
  // already org-scoped `invoices` row, the supplierOrderItems/subHireItems
  // pattern). Carries the RESOLVED xeroAccountCode/xeroTaxType per line (resolved
  // server-side at push time via the cascade in convex/lib/xeroAccountCascade.ts
  // and frozen here — an issued invoice's coding never changes retroactively when
  // a model/kit/category mapping changes later).
  invoiceLines: defineTable({
    id: v.string(),
    invoiceId: v.string(),
    sourceType: enums.InvoiceLineSourceType,
    sourceLineItemId: v.optional(v.string()),
    description: v.string(),
    quantity: v.number(),
    unitPrice: v.number(),
    lineTotal: v.number(),
    xeroAccountCode: v.optional(v.string()),
    xeroTaxType: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_invoiceId", ["invoiceId"]),

  // Payment (#1055) — a bookkeeping record against an ISSUED invoice, recorded
  // in-app (never delete this domain's rows, only void — see paymentsWrites.ts).
  // Voiding a payment recomputes the parent invoice's amountPaid/paymentStatus,
  // same "derived, never hand-typed" rule the invoice-level fields already follow.
  // Not a client-facing document (no PDF), so it doesn't fall under the "never
  // delete a finance artifact" rule that gates invoices/quotes — permanently
  // deleting a VOID invoice (invoicesWrites.ts deleteVoidNative) still refuses to
  // proceed while any of its payments are non-voided, though, so a payment's
  // existence is never silently lost either.
  payments: defineTable({
    id: v.string(),
    organizationId: v.string(),
    invoiceId: v.string(),
    projectId: v.string(),
    amount: v.number(),
    method: enums.PaymentMethod,
    reference: v.optional(v.string()),
    paidAt: v.number(),
    notes: v.optional(v.string()),
    recordedById: v.string(),
    voidedAt: v.optional(v.number()),
    voidedById: v.optional(v.string()),
    voidReason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_invoiceId", ["organizationId", "invoiceId"])
    .index("by_organizationId_projectId", ["organizationId", "projectId"]),

  // ServiceTemplate
  serviceTemplates: defineTable({
    id: v.string(),
    organizationId: v.string(),
    type: enums.ServiceType,
    title: v.string(),
    description: v.optional(v.string()),
    defaultCrewCount: v.optional(v.number()),
    defaultVehicle: v.optional(v.string()),
    defaultPricingType: v.optional(enums.PricingType),
    defaultUnitPrice: v.optional(v.number()),
    showOnDocuments: v.optional(v.boolean()),
    isAutoAdded: v.optional(v.boolean()),
    sortOrder: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"]),

  // WarehouseDashboardToken
  warehouseDashboardTokens: defineTable({
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    token: v.string(),
    tokenHash: v.string(),
    locationId: v.optional(v.string()),
    isActive: v.optional(v.boolean()),
    layout: v.optional(v.string()),
    createdById: v.string(),
    lastAccessedAt: v.optional(v.number()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_locationId", ["locationId"])
    .index("by_createdById", ["createdById"])
    .index("by_tokenHash", ["tokenHash"]),

  // TestTagAuditorToken
  testTagAuditorTokens: defineTable({
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    token: v.string(),
    tokenHash: v.string(),
    isActive: v.optional(v.boolean()),
    expiresAt: v.optional(v.number()),
    scope: v.optional(v.string()),
    createdById: v.string(),
    lastAccessedAt: v.optional(v.number()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_createdById", ["createdById"])
    .index("by_tokenHash", ["tokenHash"]),

  // WooCommerceIntegration
  wooCommerceIntegrations: defineTable({
    id: v.string(),
    organizationId: v.string(),
    isEnabled: v.optional(v.boolean()),
    webhookSecret: v.optional(v.string()),
    // Opaque per-org webhook token (#1074, A4) — the URL path segment that
    // resolves the org, replacing the ?org=/single-org-fallback scheme.
    // Distinct from webhookSecret: this selects the row, the secret verifies
    // the HMAC. Rotatable.
    webhookToken: v.optional(v.string()),
    storeUrl: v.optional(v.string()),
    productMatchField: v.optional(v.string()),
    customFieldKey: v.optional(v.string()),
    rentalStartKey: v.optional(v.string()),
    rentalEndKey: v.optional(v.string()),
    eventStartKey: v.optional(v.string()),
    deliveryAddressKey: v.optional(v.string()),
    notesKey: v.optional(v.string()),
    dateFormat: v.optional(v.string()),
    locationMetaKey: v.optional(v.string()),
    defaultLocationId: v.optional(v.string()),
    defaultProjectType: v.optional(v.string()),
    autoConfirmEnquiry: v.optional(v.boolean()),
    notifyUserIds: v.optional(v.array(v.string())),
    lastPayload: v.optional(v.any()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_webhookToken", ["webhookToken"]),

  // WooCommerceOrderLog
  wooCommerceOrderLogs: defineTable({
    id: v.string(),
    organizationId: v.string(),
    wooOrderId: v.number(),
    wooOrderNumber: v.optional(v.string()),
    status: enums.WooOrderLogStatus,
    projectId: v.optional(v.string()),
    clientId: v.optional(v.string()),
    payload: v.any(),
    errorMessage: v.optional(v.string()),
    matchResults: v.optional(v.any()),
    dateExtraction: v.optional(v.any()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_projectId", ["projectId"])
    .index("by_wooOrderId", ["wooOrderId"]),

  // XeroIntegration (WS1 #940) — per-org Xero connection + coding config, one row
  // per org (modeled on wooCommerceIntegrations). `refreshTokenEncrypted` is
  // AES-256-GCM via src/lib/crypto/secret-vault.ts (never stored plain); no access
  // token is persisted — it's minted from the refresh token on demand
  // (src/lib/xero-client.ts). `defaultAccountCode` is cascade level 4 (org
  // default); `serviceAccountDefaults` maps ServiceType -> Xero account code
  // (labour/delivery-transport/misc); `defaultTaxType` maps the org's default GST
  // rate to a Xero TaxType code. `cachedAccounts`/`cachedTaxRates` are the chart of
  // accounts + tax rates fetched on connect and via the settings-page "Refresh"
  // action — pickers read this cache, never Xero directly per keystroke.
  xeroIntegrations: defineTable({
    id: v.string(),
    organizationId: v.string(),
    isConnected: v.optional(v.boolean()),
    tenantId: v.optional(v.string()),
    tenantName: v.optional(v.string()),
    refreshTokenEncrypted: v.optional(v.string()),
    connectedAt: v.optional(v.number()),
    connectedById: v.optional(v.string()),
    defaultAccountCode: v.optional(v.string()),
    serviceAccountDefaults: v.optional(v.any()),
    defaultTaxType: v.optional(v.string()),
    cachedAccounts: v.optional(v.any()),
    cachedTaxRates: v.optional(v.any()),
    cacheRefreshedAt: v.optional(v.number()),
    cacheError: v.optional(v.string()),
    lastSyncError: v.optional(v.string()),
    // Refresh-token lease (FEATUREDOCS/66): Xero rotates the refresh token on
    // every use, so two concurrent refreshes (a user push + the payment sync)
    // would race and persist a dead token. Every refresh holds this lease.
    tokenLeaseHolder: v.optional(v.string()),
    tokenLeaseUntil: v.optional(v.number()),
    // When the payment sync last ran for this org (hourly throttle).
    paymentsSyncedAt: v.optional(v.number()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"]),

  // XeroSyncLog (WS1 #940) — audit log of every Xero API interaction (modeled on
  // wooCommerceOrderLogs). One row per push/contact-sync/token-refresh/reference
  // fetch attempt, success or failure — the operator-visible trail behind a "why
  // didn't this invoice sync" question.
  xeroSyncLogs: defineTable({
    id: v.string(),
    organizationId: v.string(),
    direction: enums.XeroSyncDirection,
    status: enums.XeroSyncLogStatus,
    invoiceId: v.optional(v.string()),
    xeroInvoiceId: v.optional(v.string()),
    clientId: v.optional(v.string()),
    payload: v.optional(v.any()),
    errorMessage: v.optional(v.string()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_invoiceId", ["invoiceId"]),

  // CheckItem
  checkItems: defineTable({
    id: v.string(),
    organizationId: v.string(),
    label: v.string(),
    description: v.optional(v.string()),
    type: v.optional(enums.CheckItemType),
    category: v.optional(v.string()),
    measurementUnit: v.optional(v.string()),
    measurementMin: v.optional(v.number()),
    measurementMax: v.optional(v.number()),
    dropdownOptions: v.optional(v.any()),
    createdById: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_createdById", ["createdById"])
    .index("by_organizationId_category", ["organizationId", "category"]),

  // ModelCheckItem
  modelCheckItems: defineTable({
    id: v.string(),
    organizationId: v.string(),
    modelId: v.string(),
    checkItemId: v.string(),
    sortOrder: v.optional(v.number()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_modelId", ["modelId"])
    .index("by_checkItemId", ["checkItemId"])
    .index("by_modelId_checkItemId", ["modelId", "checkItemId"])
    .index("by_organizationId_modelId", ["organizationId", "modelId"]),

  // KitCheckItem
  kitCheckItems: defineTable({
    id: v.string(),
    organizationId: v.string(),
    kitId: v.string(),
    checkItemId: v.string(),
    sortOrder: v.optional(v.number()),
    createdAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_kitId", ["kitId"])
    .index("by_checkItemId", ["checkItemId"])
    .index("by_kitId_checkItemId", ["kitId", "checkItemId"])
    .index("by_organizationId_kitId", ["organizationId", "kitId"]),

  // CheckRecord
  checkRecords: defineTable({
    id: v.string(),
    organizationId: v.string(),
    context: enums.CheckContext,
    lineItemId: v.optional(v.string()),
    lineItemUnitId: v.optional(v.string()),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    kitId: v.optional(v.string()),
    checkItemId: v.string(),
    checkItemLabelSnapshot: v.string(),
    checkItemTypeSnapshot: enums.CheckItemType,
    result: enums.CheckResult,
    value: v.optional(v.string()),
    notes: v.optional(v.string()),
    photos: v.optional(v.array(v.string())),
    performedById: v.string(),
    performedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_lineItemId", ["lineItemId"])
    .index("by_lineItemUnitId", ["lineItemUnitId"])
    .index("by_assetId", ["assetId"])
    .index("by_bulkAssetId", ["bulkAssetId"])
    .index("by_kitId", ["kitId"])
    .index("by_checkItemId", ["checkItemId"])
    .index("by_performedById", ["performedById"])
    .index("by_organizationId_assetId", ["organizationId", "assetId"])
    .index("by_organizationId_checkItemId", ["organizationId", "checkItemId"]),

  // WarehouseClose
  warehouseCloses: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    closedById: v.string(),
    closedAt: v.optional(v.number()),
    storedCount: v.optional(v.number()),
    damagedCount: v.optional(v.number()),
    lostCount: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_projectId", ["projectId"])
    .index("by_closedById", ["closedById"])
    .index("by_projectId_organizationId", ["projectId", "organizationId"]),

  // NotificationDismissal
  notificationDismissals: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    notificationKey: v.string(),
    dismissedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_userId", ["userId"])
    .index("by_userId_notificationKey", ["userId", "notificationKey"])
    .index("by_organizationId_userId", ["organizationId", "userId"]),

  // OrgSetupDismissal — C6 (#1104): the ONE persisted bit behind the dashboard's
  // "Finish setup" checklist (everything else on that card is derived from the
  // org's real settings, per D5/R-3.1). Deliberately its OWN table, not a reuse
  // of notificationDismissals just above: that table's pruneStaleNative GCs
  // every dismissal row for a user whose notificationKey isn't in the CALLER's
  // own activeKeys list, and its only two callers (the notification bell/page)
  // pass their own notification ids — a "setup-checklist" row parked in that
  // table would be silently deleted the next time either one fires, since
  // neither knows this feature exists. That breaks #1104's own requirement
  // ("disappears for good once dismissed"). This table has no prune mechanism
  // because there is nothing to prune against: at most one row per
  // (organizationId, userId).
  orgSetupDismissals: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    dismissedAt: v.number(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_userId", ["organizationId", "userId"]),

  // OrgActivationDismissal — D1 (#1105): the ONE persisted bit behind the
  // dashboard's "Get started" activation checklist (the four milestones
  // themselves are derived from live org state — see convex/activationMilestones.ts).
  // Same shape as orgSetupDismissals directly above, and deliberately its own
  // table for the identical reason: reusing either that table or
  // notificationDismissals would tie this feature's write-kill-switch and
  // (for notificationDismissals) prune mechanism to an unrelated feature's
  // lifecycle. Setup ("configure the company") and activation ("do the work")
  // are different jobs with different lifetimes — see FEATUREDOCS/72.
  orgActivationDismissals: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    dismissedAt: v.number(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_userId", ["organizationId", "userId"]),

  // UserNotificationPreference
  userNotificationPreferences: defineTable({
    id: v.string(),
    userId: v.string(),
    overdueMaintenance: v.optional(v.boolean()),
    overdueReturn: v.optional(v.boolean()),
    upcomingProject: v.optional(v.boolean()),
    lowStock: v.optional(v.boolean()),
    pendingInvitation: v.optional(v.boolean()),
    expiringCert: v.optional(v.boolean()),
    pendingOffers: v.optional(v.boolean()),
    pendingTimesheets: v.optional(v.boolean()),
    flaggedAsset: v.optional(v.boolean()),
    incidentReport: v.optional(v.boolean()),
    // Work-layer phase 0 (#1241, work-layer.md §10.2) — email opt-in for the new
    // stored `notifications` types. Schema-only for now, same posture as
    // lowStock/expiringCert above: not yet in prefFields/the settings form or the
    // digest sender, which still only reads the eight fields above. Wiring these
    // into the 15-minute digest cron is a later phase's job, not this one's.
    mentioned: v.optional(v.boolean()),
    assigned: v.optional(v.boolean()),
    commentReply: v.optional(v.boolean()),
    dueSoon: v.optional(v.boolean()),
    overdue: v.optional(v.boolean()),
    quoteExpiring: v.optional(v.boolean()),
    followUpBrief: v.optional(v.boolean()), // DEPRECATED (follow-up engine removed) — never read or written
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_userId", ["userId"]),

  // NotificationEmailLog
  notificationEmailLogs: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    notificationKey: v.string(),
    sentAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_userId", ["userId"])
    .index("by_userId_notificationKey", ["userId", "notificationKey"])
    .index("by_organizationId_sentAt", ["organizationId", "sentAt"]),

  // Notification — work-layer phase 0 (#1241, docs/designs/work-layer.md §10.2).
  // The ONE thing this phase stores that it did not before: Convex cannot index
  // inside commentThreads.mentionUserIds, so nothing could answer "who was
  // mentioned" until a mention is written as a durable per-user row. Written
  // INSIDE the mutation that causes it (the mention hook in convex/collaboration.ts)
  // so the comment and the notification commit together or not at all — unlike
  // logActivity, which is best-effort. All three lookup indexes are org-prefixed:
  // users are multi-org, so no index may start at userId alone (R-8.4.3).
  notifications: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    type: v.string(), // mentioned | assigned | comment_reply | due_soon | overdue
    entityType: v.string(),
    entityId: v.string(),
    title: v.string(),
    body: v.optional(v.string()),
    href: v.string(),
    dedupeKey: v.string(), // one notification per event — see by_organizationId_dedupeKey
    readAt: v.optional(v.number()),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId_userId_readAt", ["organizationId", "userId", "readAt"])
    .index("by_organizationId_userId_createdAt", ["organizationId", "userId", "createdAt"])
    .index("by_organizationId_dedupeKey", ["organizationId", "dedupeKey"]),

  // Phase 6b — idempotency ledger for Convex-scheduled email side-effects.
  // One row per delivered (or in-flight) email, keyed by a caller-supplied
  // idempotency key. Guards against action-retry double-sends: `emails.claim`
  // does a transactional first-writer-wins insert; a failed send releases the
  // claim so a later attempt can re-send. NOT a general email log — only sends
  // routed through `convex/emailActions.ts` land here.
  sentEmails: defineTable({
    idempotencyKey: v.string(),
    to: v.string(),
    subject: v.string(),
    sentAt: v.number(),
  }).index("by_idempotencyKey", ["idempotencyKey"]),

  // CustomFieldDefinition
  customFieldDefinitions: defineTable({
    id: v.string(),
    organizationId: v.string(),
    entityType: v.optional(enums.CustomFieldEntity),
    label: v.string(),
    fieldKey: v.string(),
    fieldType: v.optional(enums.CustomFieldType),
    options: v.optional(v.array(v.string())),
    required: v.optional(v.boolean()),
    helpText: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_entityType_fieldKey", ["organizationId", "entityType", "fieldKey"])
    .index("by_organizationId_entityType", ["organizationId", "entityType"]),

  // ProjectNumberSequence
  projectNumberSequences: defineTable({
    id: v.string(),
    organizationId: v.string(),
    scopeKey: v.string(),
    value: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_scopeKey", ["organizationId", "scopeKey"]),

  // ProjectTask — widened in place for the work-layer program (#1243, Phase 1,
  // design §10.1). Convex cannot rename a table and @convex-dev/migrations is
  // not installed, so widening (not a workItems copy) is what preserves every
  // row id, audit row, deep link and saved view. `checklist` stays for one
  // release (expand-contract) until the backfill migration retires it.
  projectTasks: defineTable({
    id: v.string(),
    organizationId: v.string(),
    // Optional as of Phase 1 — personal and client-scoped work has no project.
    // Every pre-Phase-1 row has this set; nothing back-fills it to optional,
    // the column itself just now permits absence.
    projectId: v.optional(v.string()),
    title: v.string(),
    description: v.optional(v.string()),
    status: v.optional(enums.ProjectTaskStatus),
    priority: v.optional(enums.ProjectTaskPriority),
    dueDate: v.optional(v.number()),
    sortOrder: v.optional(v.number()),
    // Retained for exactly one release after the checklist backfill migration
    // ships (expand-contract — Convex functions deploy before the app image),
    // then dropped. New rows should use subtasks (parentId), never this.
    checklist: v.optional(v.any()),
    assigneeUserId: v.optional(v.string()),
    assigneeCrewId: v.optional(v.string()),
    createdById: v.optional(v.string()),
    completedAt: v.optional(v.number()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    // — Phase 1 additions (design §10.1) —
    kind: v.optional(v.string()), // DEPRECATED (work layer removed) — never written
    stage: v.optional(v.string()), // DEPRECATED (work layer removed) — never written
    // One level of subtasks — replaces `checklist`. A child inherits
    // projectId/organizationId from its parent and has no stage/sourceKey.
    parentId: v.optional(v.string()),
    // The opening end of a SPAN: a row with both dates runs from startDate to
    // dueDate, drawing as a bar on the Work tab's calendar and staying visible
    // in every list for the whole stretch. It does NOT defer or hide the row —
    // the Phase-1 comment here claimed that, but the field was never written or
    // read by anything, so #tae40e's span is the first meaning it has had.
    // `assertDateSpanOrdered` (projectTasksWrites.ts) keeps start <= due.
    startDate: v.optional(v.number()), // org-tz midnight
    dueTime: v.optional(v.string()), // "HH:mm" in the org timezone
    scheduledStart: v.optional(v.number()), // the agenda block (phase 1 Today)
    scheduledEnd: v.optional(v.number()),
    snoozedUntil: v.optional(v.number()),
    estimateMinutes: v.optional(v.number()),
    tags: v.optional(v.array(v.string())), // free-form strings, FEATUREDOCS/26 shape — no tag table
    // Deterministic identity for system-created or promoted rows — set when a
    // human promotes a derived Triage signal (§9, e.g. "quote:expiring:<quoteId>"),
    // by template seeding ("template:<key>:<status>"), and by the follow-up
    // engine ("quote:nonext:<quoteId>", reusing the signal key it replaces).
    sourceKey: v.optional(v.string()),
    isPrivate: v.optional(v.boolean()),
    // Set when seeded from a workTemplates row on a lifecycle transition (§8.2).
    templateId: v.optional(v.string()),
    // — Phase 2 additions (#1244, design §8.2) —
    // Never set on a subtask (recurrence is a top-level-task concept, same as
    // stage) — the next occurrence is a NEW top-level row, created only when
    // the current one is marked DONE (Todoist model), never pre-generated.
    recurrence: v.optional(v.any()), // DEPRECATED (work layer removed) — never written
    // Org member ids who watch this item — added/removed via
    // watchNative/unwatchNative. Bounded (fieldGuards) the same way `tags` is.
    // Notification-on-activity for watchers is a documented follow-up
    // (FEATUREDOCS/50) — this phase ships the field + the add/remove UI, not
    // a new notification type.
    watcherUserIds: v.optional(v.array(v.string())),
    // Follow-up automation (docs/designs/follow-up-automation.md §8.4) — set
    // ONLY on rows the follow-up engine owns (convex/lib/followUpReconcile.ts).
    // Its presence is what makes a row "automated": human closes/edits of such
    // a row go back through the reconciler.
    automation: v.optional(v.any()), // DEPRECATED (follow-up engine removed) — never written
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_projectId", ["projectId"])
    .index("by_assigneeUserId", ["assigneeUserId"])
    .index("by_assigneeCrewId", ["assigneeCrewId"])
    .index("by_createdById", ["createdById"])
    .index("by_organizationId_projectId", ["organizationId", "projectId"])
    .index("by_projectId_status", ["projectId", "status"])
    .index("by_assigneeUserId_status", ["assigneeUserId", "status"])
    .index("by_assigneeCrewId_status", ["assigneeCrewId", "status"])
    // Org-prefixed — users are multi-org, so no index may start at a bare
    // assignee id (R-8.4.3: every global-index read must be org-checked; a
    // composite index that starts with organizationId sidesteps the question
    // entirely for this read shape).
    .index("by_organizationId_assigneeUserId_status", ["organizationId", "assigneeUserId", "status"])
    .index("by_organizationId_assigneeCrewId_status", ["organizationId", "assigneeCrewId", "status"])
    .index("by_organizationId_status_dueDate", ["organizationId", "status", "dueDate"])
    .index("by_parentId", ["parentId"])
    .searchIndex("search_title", { searchField: "title", filterFields: ["organizationId"] }),

  // ProjectTaskLinks (UX Phase 10 Slice E, owner-approved 2026-11-24) — a task may point at
  // a line item, a file or a discussion thread on its own job: "Book the truck" -> the
  // transport line. One row per (taskId, linkedKind, linkedId). It stores ONLY the pointer:
  // nothing about the target is copied, so a renamed line or file never goes stale. The
  // target's row id (a line/file `id`, or a thread's Convex `_id`) is checked to belong to
  // the task's job and org on every write and every read. Deliberately NOT the retired
  // `workItemLinks` shape (no typed relations, no cross-job links).
  projectTaskLinks: defineTable({
    id: v.string(),
    organizationId: v.string(),
    taskId: v.string(),
    linkedKind: v.union(v.literal("lineItem"), v.literal("file"), v.literal("discussion"), v.literal("service")),
    linkedId: v.string(),
    createdById: v.string(),
    createdAt: v.number(),
  })
    .index("by_cuid", ["id"])
    .index("by_taskId", ["taskId"])
    .index("by_linked", ["linkedKind", "linkedId"]),

  // WorkSignalState — a human's decision (snoozed/dismissed/promoted) about a
  // DERIVED Triage signal (#1243, design §10.3/§9). Nothing else about a
  // signal is ever stored — this table exists only so a human's snooze or
  // dismissal survives across reads. Rows are per-user: one PM dismissing a
  // signal never hides it from another. Pruned after 90 days of the
  // underlying sourceKey producing no signal (same pattern as
  // notificationDismissals).
  // DEPRECATED (2026-10) — the work layer was removed; nothing reads or writes this table.
  // Kept only because Convex rejects a schema push that drops a table still holding data.
  // Drop it after a data-wipe migration (FEATUREDOCS/50).
  workSignalStates: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    sourceKey: v.string(), // deterministic — names the underlying row (§9)
    state: v.union(v.literal("snoozed"), v.literal("dismissed"), v.literal("promoted")),
    snoozedUntil: v.optional(v.number()),
    promotedWorkItemId: v.optional(v.string()), // set when promoted to a real projectTasks row
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId_userId_sourceKey", ["organizationId", "userId", "sourceKey"])
    .index("by_organizationId_sourceKey", ["organizationId", "sourceKey"]),

  // WorkTemplate — an org's own set of work items to seed when a project enters
  // a lifecycle status (#1243 Phase 1, design doc §8.2). No admin UI exists yet
  // to write these (a later phase) — an org with zero rows here falls back to
  // DEFAULT_CONFIRMED_TEMPLATES (convex/lib/workTemplateSeeding.ts), which is
  // itself literally the design doc's five worked examples. The table exists now
  // so that future UI has somewhere to write without another schema change.
  // DEPRECATED (2026-10) — the work layer was removed; nothing reads or writes this table.
  // Kept only because Convex rejects a schema push that drops a table still holding data.
  // Drop it after a data-wipe migration (FEATUREDOCS/50).
  workTemplates: defineTable({
    id: v.string(),
    organizationId: v.string(),
    title: v.string(),
    stage: v.string(),
    triggerStatus: v.string(), // a projects.status value; only "CONFIRMED" is wired so far
    // Offsets are relative to project start/end (§8.2) or the moment the
    // template seeds ("trigger") — e.g. an admin task due shortly after
    // confirmation vs. a venue check tied to the event date itself.
    offsetFrom: v.union(v.literal("trigger"), v.literal("rentalStart"), v.literal("rentalEnd")),
    offsetDays: v.number(),
    isActive: v.optional(v.boolean()), // absent = active
    sortOrder: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_triggerStatus", ["organizationId", "triggerStatus"]),

  // PushSubscription — a browser's Web Push subscription (#1244, design §13
  // "web push"). One row per (device, browser profile): `endpoint` is the
  // push service URL the browser's PushManager returned and is the natural
  // dedupe key (re-subscribing the same device upserts, never duplicates).
  // Scoped to (organizationId, userId) — a person subscribed in two orgs
  // holds two rows, so an org switch doesn't silently redirect their pushes.
  // NOTE (scope, #1244): this table + the subscribe/unsubscribe flow are the
  // full deliverable this phase ships. The actual push-SEND wiring (a
  // server-side job calling the Web Push protocol against these rows on a
  // notification event) is a documented follow-up — see FEATUREDOCS/50's
  // "Web push (subscription only)" section — so that a real send integration
  // isn't rushed in behind an already-large phase.
  pushSubscriptions: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    userAgent: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_userId", ["organizationId", "userId"])
    // Global — the natural upsert/delete key on re-subscribe from the same
    // device; every reader that walks it re-checks organizationId (R-8.4.3).
    .index("by_endpoint", ["endpoint"]),

  // SavedTableView
  savedTableViews: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    tableId: v.string(),
    name: v.string(),
    config: v.any(),
    isDefault: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_userId", ["userId"])
    .index("by_organizationId_userId_tableId_name", ["organizationId", "userId", "tableId", "name"])
    .index("by_userId_tableId", ["userId", "tableId"]),

  // DashboardLayout — the customizable widget-board dashboard. One row
  // per (organizationId, userId): a member's own drag-and-resize arrangement
  // of dashboard/Today widgets. `by_organizationId_userId` (never a bare
  // `by_userId` — R-8.4.3, a user is multi-org elsewhere in this codebase) is
  // the read path's own index; `by_organizationId` (same pattern as
  // `savedTableViews`) exists purely so this table pages as a DIRECT export
  // (`scripts/org-export-tables.ts`/`convex/orgExport.ts`) rather than a
  // full-table FILTER scan — `exportTablePage` hardcodes that exact index
  // name. `by_cuid` is kept for parity with every other cuid-keyed table but
  // isn't on any read path. `widgets` intentionally has no per-widget config
  // beyond geometry — v1's widgets are all parameter-free (see
  // src/lib/dashboard-widgets.ts); a widget needing its own settings later
  // adds an optional field here, not a second table.
  dashboardLayouts: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    widgets: v.array(
      v.object({
        id: v.string(),
        kind: v.string(),
        x: v.number(),
        y: v.number(),
        w: v.number(),
        h: v.number(),
      }),
    ),
    updatedAt: v.number(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_userId", ["organizationId", "userId"]),

  // The scanner run's remembered settings, one row per (org, user): scanner plan §6b. Absent = not chosen.
  userScanPreferences: defineTable({
    id: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    checkMode: v.optional(v.union(v.literal("ask"), v.literal("inline"), v.literal("batch"))),
    accessoryChoice: v.optional(v.union(v.literal("ask"), v.literal("defaults"), v.literal("all"), v.literal("item"))),
    updatedAt: v.number(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_userId", ["organizationId", "userId"]),

  // Phone as scanner (desktop app spec, phase 1; FEATUREDOCS/85). A laptop page opens a session and shows a QR;
  // a signed-in phone claims it with the QR's secret (stored ONLY as its SHA-256), the laptop user allows the phone
  // by name, then each phone scan is one `scanSessionEvents` row the laptop consumes through its own scan path.
  // The rules (timings, effective status) are `convex/lib/scanPairing.ts`.
  scanSessions: defineTable({
    id: v.string(),
    organizationId: v.string(),
    ownerUserId: v.string(),
    ownerName: v.string(),
    /** Cleared once claimed: the code is single-use. */
    secretHash: v.optional(v.string()),
    status: v.union(v.literal("waiting"), v.literal("requested"), v.literal("active"), v.literal("ended")),
    endReason: v.optional(
      v.union(
        v.literal("denied"),
        v.literal("ended_by_laptop"),
        v.literal("ended_by_phone"),
        v.literal("expired"),
        v.literal("idle"),
        v.literal("laptop_gone"),
      ),
    ),
    phoneUserId: v.optional(v.string()),
    phoneUserName: v.optional(v.string()),
    phoneDeviceLabel: v.optional(v.string()),
    nextSeq: v.number(),
    createdAt: v.number(),
    expiresAt: v.number(),
    requestedAt: v.optional(v.number()),
    activatedAt: v.optional(v.number()),
    lastActivityAt: v.number(),
    laptopSeenAt: v.number(),
    endedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_status_laptopSeenAt", ["status", "laptopSeenAt"])
    .index("by_status_endedAt", ["status", "endedAt"]),

  scanSessionEvents: defineTable({
    id: v.string(),
    organizationId: v.string(),
    sessionId: v.string(),
    seq: v.number(),
    /** The phone's own id for the scan, so a retried send is one event. */
    clientScanId: v.string(),
    raw: v.string(),
    scannedAt: v.number(),
    resultTone: v.optional(v.union(v.literal("ok"), v.literal("warn"), v.literal("error"))),
    resultMessage: v.optional(v.string()),
    consumedAt: v.optional(v.number()),
  })
    .index("by_cuid", ["id"])
    .index("by_sessionId_seq", ["sessionId", "seq"])
    .index("by_sessionId_clientScanId", ["sessionId", "clientScanId"])
    .index("by_sessionId_consumedAt_seq", ["sessionId", "consumedAt", "seq"]),

  // ─── Collaboration substrate ───────────────────────────────────────────────

  // Comment threads. Each thread belongs to an entity (e.g. project) and
  // optionally a sub-target (e.g. a specific line item).
  commentThreads: defineTable({
    orgId: v.string(),
    entityType: v.string(),
    entityId: v.string(),
    targetType: v.optional(v.string()),
    targetId: v.optional(v.string()),
    status: v.union(v.literal("open"), v.literal("resolved")),
    // Blocking threads gate the project's prep / send-out / forward workflow
    // until resolved. Optional so pre-existing threads default to non-blocking.
    isBlocking: v.optional(v.boolean()),
    // Denormalised project id for cross-project blocking summaries (dashboard /
    // project list). For project comments this equals entityId; carried
    // explicitly so the value is stable even for non-"project" entityTypes.
    projectId: v.optional(v.string()),
    // User ids mentioned anywhere in the thread (union across comments). Drives
    // the dashboard "mentioned in a blocking comment" surface.
    mentionUserIds: v.optional(v.array(v.string())),
    createdBy: v.string(),
    createdByName: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    resolvedBy: v.optional(v.string()),
    resolvedAt: v.optional(v.number()),
  })
    .index("by_orgId_entityId", ["orgId", "entityId"])
    .index("by_orgId_targetId", ["orgId", "targetId"])
    .index("by_orgId_isBlocking", ["orgId", "isBlocking"])
    .index("by_orgId_isBlocking_status", ["orgId", "isBlocking", "status"])
    .index("by_orgId_projectId", ["orgId", "projectId"])
    .index("by_createdBy", ["createdBy"]),

  // Individual comments within a thread.
  comments: defineTable({
    orgId: v.string(),
    threadId: v.string(), // Convex _id of the commentThreads doc
    body: v.string(),
    authorId: v.string(),
    authorName: v.string(),
    authorColor: v.string(),
    mentionUserIds: v.optional(v.array(v.string())),
    createdAt: v.number(),
    editedAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
  })
    .index("by_threadId", ["threadId"])
    .index("by_orgId_threadId", ["orgId", "threadId"])
    .index("by_orgId_authorId", ["orgId", "authorId"]),

  // Lightweight review/follow-up markers on quote line items and sections.
  // Separate from comment threads: a marker can exist without a discussion.
  reviewMarkers: defineTable({
    orgId: v.string(),
    entityType: v.string(),
    entityId: v.string(),
    targetType: v.string(),
    targetId: v.string(),
    status: v.union(v.literal("needs_review"), v.literal("follow_up"), v.literal("resolved")),
    reason: v.optional(v.string()),
    note: v.optional(v.string()),
    createdBy: v.string(),
    createdByName: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    resolvedBy: v.optional(v.string()),
    resolvedAt: v.optional(v.number()),
  })
    .index("by_orgId_entityId", ["orgId", "entityId"])
    .index("by_orgId_targetId", ["orgId", "targetId"])
    .index("by_createdBy", ["createdBy"]),

  // Lightweight activity log for collaboration context (not an audit trail).
  // Records quote changes, comments, markers for the project activity feed.
  // Work-layer Phase 3 (#1245, design §10) — `clientId`/`contactId` are
  // DENORMALISED at write time (`recordActivity` in collaboration.ts resolves
  // them from entityType/entityId/projectId) so the client timeline read
  // model (`convex/clientTimeline.ts`) is an indexed read, never a scan.
  // Absent on every pre-Phase-3 row and on any row whose entity has no
  // resolvable client (e.g. a comment on an asset/supplier) — a timeline
  // read simply won't surface those, which is correct (there's no client to
  // show them on). Human-logged rows (call/email/note/next-step outcome,
  // `clientTimelineWrites.ts`) are also stored here, entityType "client".
  activityEvents: defineTable({
    orgId: v.string(),
    actorUserId: v.string(),
    actorName: v.string(),
    actorColor: v.string(),
    entityType: v.string(),
    entityId: v.string(),
    targetType: v.optional(v.string()),
    targetId: v.optional(v.string()),
    action: v.string(),
    summary: v.string(),
    metadata: v.optional(v.any()),
    clientId: v.optional(v.string()),
    contactId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_orgId_entityId_createdAt", ["orgId", "entityId", "createdAt"])
    .index("by_orgId_createdAt", ["orgId", "createdAt"])
    .index("by_orgId_clientId_createdAt", ["orgId", "clientId", "createdAt"])
    .index("by_orgId_contactId_createdAt", ["orgId", "contactId", "createdAt"]),

  // WorkItemLink — join table linking a work item (`projectTasks` row) to any
  // other entity (client, contact, quote, invoice, service, crew assignment,
  // asset, line item, location). Work-layer Phase 3 (#1245, design §8.2/§10).
  // A JOIN TABLE rather than an array field on `projectTasks`: Convex cannot
  // index inside an array, and "all work linked to this client" must be an
  // indexed read (`by_organizationId_entityType_entityId`), not a collection
  // scan filtering client-side. `organizationId` is denormalised from the
  // work item at link time (not a foreign-key-only join) so every read here
  // is org-checked without a second lookup — same posture as `workSignalStates`.
  // DEPRECATED (2026-10) — the work layer was removed; nothing reads or writes this table.
  // Kept only because Convex rejects a schema push that drops a table still holding data.
  // Drop it after a data-wipe migration (FEATUREDOCS/50).
  workItemLinks: defineTable({
    id: v.string(),
    organizationId: v.string(),
    workItemId: v.string(), // projectTasks.id
    entityType: v.string(),
    entityId: v.string(),
    createdAt: v.number(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_workItemId", ["workItemId"])
    .index("by_organizationId_entityType_entityId", ["organizationId", "entityType", "entityId"]),

  // Denormalised dashboard stat counters (Phase 3). One row per org holding the
  // counts getDashboardStats used to derive by whole-org `.collect()` + JS count
  // — read O(1) by the native dashboard instead of scanning the asset registry /
  // line-item table. Maintained IN-TRANSACTION on every counted write via
  // `bumpCountersForTable` / `bump*Counters` (convex/lib/counters.ts), wired into the
  // generated + custom + native (`*Writes.ts`) mutations and the warehouseOps status
  // choke point (§3.6). `dashboardCounters.reconcile` recomputes authoritatively
  // (backfill + periodic drift backstop; `updatedAt` = last reconcile).
  // Date-derived metrics (maintenanceDue, overdueReturns) are NOT stored here —
  // they're computed at read from bounded indexed queries (nothing writes at the
  // moment a date passes).
  dashboardCounters: defineTable({
    organizationId: v.string(),
    // Reconcile SNAPSHOT of the six counters (the LIVE truth is the sharded counter,
    // convex/lib/shardedCounter.ts — this row is the freshness/ready marker).
    activeAssets: v.number(),
    checkedOutAssets: v.number(),
    bulkQuantity: v.number(),
    activeProjects: v.number(),
    activeCrew: v.number(),
    pendingCrewOffers: v.number(),
    updatedAt: v.number(),
    // Set by reconcile once the SHARDED counters are seeded from a source recompute
    // (gate #3). "Ready" gates on this, NOT row existence: a legacy pre-migration row
    // exists but has unseeded shards, so it must read as not-ready (client falls back
    // a loading state) until reconcileIfStale re-seeds on first view.
    shardsSeededAt: v.optional(v.number()),
  }).index("by_organizationId", ["organizationId"]),

  // ── Project lifecycle locking & versioning (#957/#791/#792/#793) ────────────
  //
  // ProjectSnapshot — whole-project version, parent row. Captured at the
  // forward →CONFIRMED / →COMPLETED transitions and at every unlock-session
  // open (the discard target). Never overwritten — a re-crossing takes a NEW
  // row, so the list is a full version history. See convex/lib/projectSnapshots.ts.
  projectSnapshots: defineTable({
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    // QUOTE_SENT (#986) — the frozen entity state for a quote revision, captured
    // by quotesWrites.sendNative. Unlike the status-driven reasons it carries
    // `revision`, so "as of quote v2" and "the snapshot taken at v2" are the
    // same row (one shared counter — projects.revision).
    // VERSION_SAVED (#1085) — the same "carries `revision`" shape as QUOTE_SENT,
    // taken by `projectVersionsWrites.saveVersionNative` (an explicit user save)
    // and by `quotesWrites.newVersionNative` (capturing the revision it moves
    // past). PRE_PROMOTE (#1085, consumed starting Phase 2) — the auto-capture
    // of the live state immediately before a promote overwrites it.
    // UNLOCK is DEPRECATED (#1230, Phase 4) — `projectUnlockSessionsWrites.ts`
    // (its only writer) is deleted along with the whole unlock-session
    // mechanism; kept in the union only because a pre-#1230 project's history
    // may already have a row with this reason (same reasoning as `quotes.
    // protected` above) — never written from now on.
    reason: v.union(
      v.literal("CONFIRMED"),
      v.literal("COMPLETED"),
      v.literal("UNLOCK"),
      v.literal("QUOTE_SENT"),
      v.literal("VERSION_SAVED"),
      v.literal("PRE_PROMOTE"),
    ),
    revision: v.optional(v.number()),
    takenAt: v.number(),
    takenBy: v.string(),
    takenByName: v.optional(v.string()),
    statusFrom: v.optional(v.string()),
    statusTo: v.optional(v.string()),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_projectId", ["projectId"])
    .index("by_projectId_takenAt", ["projectId", "takenAt"]),

  // ProjectSnapshotEntry — one row per captured entity (project/category/group/
  // lineItem/service/crewAssignment), not a single JSON blob — avoids Convex's
  // ~1MB doc limit on large projects and makes diffing a queryable join instead
  // of a client-side JSON walk. `data` is the entity's field snapshot (no _id/
  // _creationTime — see captureProjectSnapshot).
  projectSnapshotEntries: defineTable({
    id: v.string(),
    organizationId: v.string(),
    snapshotId: v.string(),
    // #1080/#1101 added subHire/subHireItem/subHireGroup/categorySlot so a
    // version-viewing render can reproduce the live Equipment tab's exact
    // table (sub-hire groups, categorySlots-driven combined order) — kept in
    // lockstep with `convex/lib/projectSnapshots.ts`'s `SnapshotEntityType`
    // and the other redeclarations of this union (R-3.1). Additive/backward-
    // compatible: every existing row's value is still a member.
    entityType: v.union(
      v.literal("project"),
      v.literal("category"),
      v.literal("group"),
      v.literal("lineItem"),
      v.literal("service"),
      v.literal("crewAssignment"),
      v.literal("subHire"),
      v.literal("subHireItem"),
      v.literal("subHireGroup"),
      v.literal("categorySlot"),
    ),
    entityId: v.string(),
    data: v.any(),
  })
    .index("by_cuid", ["id"])
    .index("by_organizationId", ["organizationId"])
    .index("by_snapshotId", ["snapshotId"])
    .index("by_snapshotId_entityType", ["snapshotId", "entityType"])
    .index("by_snapshotId_entityId", ["snapshotId", "entityId"]),

  // ProjectUnlockSession — DELETED (#1230, Phase 4 of "Project versioning v2"):
  // the 4-tier lock system (#791/#792's FINANCIAL/FULL unlock sessions) it
  // supported no longer exists, replaced by the single `projects.pricingLocked`
  // boolean + `projectPricingLockWrites.ts`'s `lockPricingNative`/
  // `unlockPricingNative`. See FEATUREDOCS/78's Phase 4 section.


  // PostHog product-event export cursor (convex/posthogExport.ts): ONE row per
  // export stream, holding the `_creationTime` of the last `activityLogs` row
  // sent. Platform-scoped (no organizationId): it is the export job's own
  // bookkeeping, never read by a user-facing query.
  posthogExportCursors: defineTable({
    name: v.string(),
    lastCreationTime: v.number(),
    updatedAt: v.number(),
  }).index("by_name", ["name"]),

});
