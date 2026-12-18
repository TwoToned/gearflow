/**
 * AUTHORITATIVE table classification for the semantic per-org export.
 *
 * Shared by `scripts/export-org.ts` (the exporter) and `convex/orgExport.test.ts`
 * (the coverage guard). The "no silent caps" contract: every one of the Convex
 * schema's tables must appear in exactly one bucket below. The coverage test
 * parses `convex/schema.ts` and fails if the schema grows a table this file
 * doesn't classify — so a new table makes the build FAIL, never silently drop.
 *
 * Buckets
 * -------
 *  • DIRECT_TABLES     — has a `by_organizationId` index; page via that index.
 *  • FILTER_TABLES     — has an org column but NO `by_organizationId` index; export
 *                        by full-table scan + `.filter()` on the named org field.
 *                        Covers `storedFiles` (organizationId) AND the three
 *                        collaboration tables commentThreads/comments/reviewMarkers,
 *                        which carry a direct `orgId` field. (The task listed those
 *                        three under "parent-join", but each has its own org field,
 *                        so a filtered scan on `orgId` is exact and does NOT depend
 *                        on which parent entities were exported — the cleanest
 *                        resolution. Documented here + in the exporter.)
 *  • PARENT_JOIN       — true children with NO org column; collect via their
 *                        org-scoped parent's cuid ids over the child's FK index.
 *  • EXCLUDED          — auth / platform-global / ephemeral, each with a reason.
 *                        `organizations` is exported separately as `orgRow`.
 */

export const SCHEMA_VERSION = "1";

/** 79 tables, each with a `by_organizationId` index. */
export const DIRECT_TABLES = [
  "activityLogs",
  "apiKeys",
  "assetBulkChildren",
  "assetMedia",
  "assets",
  "assetScanLogs",
  "bulkAssets",
  "categories",
  "checkItems",
  "checkRecords",
  "clientContacts",
  "clientMedia",
  "clients",
  "crewAssignments",
  "crewAvailabilities",
  "crewDocuments",
  "crewMembers",
  "crewRoles",
  "crewSkills",
  "crewTimeEntries",
  "customFieldDefinitions",
  "dashboardCounters",
  // the widget board — has its own `by_organizationId` index (alongside the read
  // path's `by_organizationId_userId`) precisely so it can export DIRECT.
  "dashboardLayouts",
  "fileUploads",
  "groupTemplateItems",
  "groupTemplates",
  "invitations",
  "invoices",
  "jobTypePaperwork",
  "jobTypes",
  // #1004 follow-up — per-org Mira LLM settings (OpenRouter key, encrypted at
  // rest, + model + writeAccessEnabled). Same posture as xeroIntegrations/
  // wooCommerceIntegrations: real admin-configured integration state worth
  // restoring, even though the secret itself is encrypted ciphertext.
  "miraOrgSettings",
  "kitBulkItems",
  "kitAccessories",
  "kitCheckItems",
  "kitMedia",
  "kitRevenueAllocations",
  "kits",
  "kitSerializedItems",
  "lineItemMergeMaps",
  "locationMedia",
  "locations",
  "maintenanceParts",
  "maintenanceRecords",
  "members",
  "modelBulkAccessories",
  "modelCustomAccessories",
  "modelCheckItems",
  "modelMedia",
  "models",
  "notificationDismissals",
  "notificationEmailLogs",
  "orgActivationDismissals",
  "orgSettings",
  "orgSetupDismissals",
  "payments",
  "pendingOrgJoinRequests",
  "pendingSSOApprovals",
  "projectCategories",
  "projectContainers",
  "projectGroups",
  "projectLineItems",
  "projectLineItemUnits",
  "projectManagers",
  "projectMedia",
  "projectModelRevenues",
  "projectNumberSequences",
  "projects",
  "projectServices",
  "projectSnapshotEntries",
  "projectSnapshots",
  "projectTasks",
  // #1230 Phase 4 ("Project versioning v2", parent #1221) deleted
  // `projectUnlockSessions` along with the rest of the 4-tier lock system —
  // no replacement table (the whole rule is now `projects.pricingLocked`).
  // #1226 Phase 1 ("Project versioning v2", parent #1221) — has its own
  // `by_organizationId` index, same as every other project child table above.
  "projectVersions",
  // Work-layer phase 2 (#1244) — has its own by_organizationId index (plus a
  // composite by_organizationId_userId for the per-user read).
  "pushSubscriptions",
  "quotes",
  "savedTableViews",
  "serviceSchedules",
  "serviceTemplates",
  "ssoProviders",
  "subHireMedia",
  "subHires",
  "supplierContacts",
  "supplierDocuments",
  "supplierModelRates",
  "supplierOrderFiles",
  "supplierOrders",
  "suppliers",
  "testProfiles",
  "testTagAssets",
  "testTagAuditorTokens",
  "testTagRecords",
  // Scanner run Phase 5 — a member's remembered scanner chips; own by_organizationId index.
  "userScanPreferences",
  "warehouseCloses",
  "warehouseDashboardTokens",
  "webhookDeliveries",
  "webhooks",
  "wooCommerceIntegrations",
  "wooCommerceOrderLogs",
  // Work-layer phase 1 (#1243) — has its own by_organizationId index.
  "workTemplates",
  // Work-layer phase 3 (#1245) — has its own by_organizationId index
  // (denormalised at link time, not a pure FK-only join).
  "workItemLinks",
  // WS1 (#940) — Xero integration config + audit log.
  "xeroIntegrations",
  "xeroSyncLogs",
] as const;

/** Tables with an org column but no `by_organizationId` index → filtered scan. */
export const FILTER_TABLES = [
  // Durable scan receipts are tenant restore state; never export across orgId.
  { table: "scanReceipts", orgField: "orgId" },
  { table: "storedFiles", orgField: "organizationId" },
  { table: "commentThreads", orgField: "orgId" },
  { table: "comments", orgField: "orgId" },
  { table: "reviewMarkers", orgField: "orgId" },
  // Work-layer phase 0 (#1241) — org-prefixed composite indexes only, no plain
  // by_organizationId index (work-layer.md §10.2), so this is a filtered scan.
  { table: "notifications", orgField: "organizationId" },
  // Work-layer phase 1 (#1243) — same posture as notifications above: only
  // composite org-prefixed indexes exist (work-layer.md §10.3).
  { table: "workSignalStates", orgField: "organizationId" },
] as const;

/**
 * Children with no org column. `field` is the FK on the child; `index` is the
 * child's single-field index on that FK; `parentTable` supplies the org-scoped
 * cuid ids we join against (parent already exported via DIRECT).
 */
export const PARENT_JOIN = [
  { table: "supplierOrderItems", parentTable: "supplierOrders", index: "by_orderId", field: "orderId" },
  { table: "subHireItems", parentTable: "subHires", index: "by_subHireId", field: "subHireId" },
  { table: "subHireGroups", parentTable: "subHires", index: "by_subHireId", field: "subHireId" },
  { table: "crewShifts", parentTable: "crewAssignments", index: "by_assignmentId", field: "assignmentId" },
  { table: "maintenanceRecordAssets", parentTable: "maintenanceRecords", index: "by_maintenanceRecordId", field: "maintenanceRecordId" },
  { table: "subTestRecords", parentTable: "testTagRecords", index: "by_testTagRecordId", field: "testTagRecordId" },
  { table: "categorySlots", parentTable: "projectCategories", index: "by_projectCategoryId", field: "projectCategoryId" },
  // WS1 (#940) — invoiceLines has no organizationId column by design (joined
  // via invoiceId into an already org-scoped `invoices` row).
  { table: "invoiceLines", parentTable: "invoices", index: "by_invoiceId", field: "invoiceId" },
  // UX Phase 10 Slice E — task links carry organizationId but (by the approved schema) no
  // `by_organizationId` index, so they export through their task (`by_taskId`), already org-scoped.
  { table: "projectTaskLinks", parentTable: "projectTasks", index: "by_taskId", field: "taskId" },
] as const;

/** Excluded with reason. `organizations` handled separately as `orgRow`. */
export const EXCLUDED = {
  // Better Auth machinery — credentials/sessions, not domain data.
  // passkeys is a Better Auth WebAuthn credential — it has NO by_organizationId
  // index (by_cuid/by_userId/by_credentialID only), so it's auth, not domain data.
  auth: ["accounts", "backupCodes", "jwkses", "passkeys", "sessions", "twoFactors", "users", "verifications"],
  // Platform/global, not per-org restore state.
  // systemFlags is a platform-global singleton (the browser-write kill-switch) —
  // operational state, not per-org domain data.
  // oauthClients (Phase 7, #1003) is a global registry of dynamically-
  // registered MCP OAuth clients (RFC 7591) — no `organizationId` column at
  // all, same posture as Better Auth's own client/session tables: platform
  // infrastructure a single org export cannot meaningfully restore or scope.
  // posthogExportCursors is the audit-log → PostHog exporter's own cursor
  // (convex/posthogExport.ts): one platform-global row, no organizationId.
  platform: ["siteSettings", "sentEmails", "organizations", "systemFlags", "oauthClients", "posthogExportCursors"],
  // Ephemeral / live-only presence + preferences — no restore value.
  // apiIdempotency is the API/MCP replay ledger: short-lived dedup rows whose
  // `result` blobs are cached copies of data the real tables already hold.
  // Restoring them would let a stale key replay into a fresh org, and exporting
  // them would duplicate row contents outside their own table's redaction path.
  // apiRequestLog is the API/MCP per-key request log (#998): observability rows
  // (ts/operation/status/latency + redacted args) with a 30-day retention cron,
  // not domain data — same exclusion rationale as apiIdempotency.
  // oauthAuthorizationCodes (Phase 7, #1003) has an `organizationId` column
  // but no `by_organizationId` index (it's the one-shot authorization_code
  // hop, redeemed within a single HTTP round trip and expiring in ~120s) —
  // same "restoring a dead short-lived credential has no value" rationale as
  // apiIdempotency, so excluded rather than added to FILTER_TABLES.
  // miraKeys (Phase 8, #1004) holds an ENCRYPTED bearer secret per (org, user) —
  // Mira's own internal apiKeys binding. Exporting it would move an encrypted
  // credential outside the vault's own org/key context; restoring it into a
  // fresh org would let stale ciphertext authenticate against a key row that no
  // longer matches it. Re-provisions itself lazily on next use either way.
  // miraConversations/miraMessages (#1004 follow-up — Mira LLM tool-calling)
  // are a live chat transcript, not restore-critical business data: neither
  // has a `by_organizationId` index (miraConversations is keyed
  // organizationId+userId, miraMessages by conversationId only), and — like
  // miraKeys — a member's Mira thread regenerates itself on next use, so
  // there's nothing lost by leaving it out of a semantic org export.
  ephemeral: [
    "activityEvents",
    "userNotificationPreferences",
    "apiIdempotency",
    "apiRequestLog",
    "oauthAuthorizationCodes",
    "miraKeys",
    "miraConversations",
    "miraMessages",
    // scanSessions/scanSessionEvents (phone as scanner, FEATUREDOCS/85) are a
    // live pairing between a laptop and a phone and the scans in flight between
    // them. Every row ends within ~30 minutes and is deleted 24 hours later, so
    // there is nothing to restore into another org.
    "scanSessions",
    "scanSessionEvents",
  ],
} as const;

/**
 * `*Media` tables (all also in DIRECT) plus their owning entity ref field. Used
 * to build the file manifest alongside `storedFiles`.
 */
export const MEDIA_TABLES = [
  { table: "modelMedia", refField: "modelId" },
  { table: "assetMedia", refField: "assetId" },
  { table: "kitMedia", refField: "kitId" },
  { table: "projectMedia", refField: "projectId" },
  { table: "clientMedia", refField: "clientId" },
  { table: "locationMedia", refField: "locationId" },
  { table: "subHireMedia", refField: "subHireId" },
] as const;

export const EXPORTED_TABLES: string[] = [
  ...DIRECT_TABLES,
  ...FILTER_TABLES.map((f) => f.table),
  ...PARENT_JOIN.map((p) => p.table),
];

export const EXCLUDED_TABLES: string[] = [
  ...EXCLUDED.auth,
  ...EXCLUDED.platform,
  ...EXCLUDED.ephemeral,
];

/** Full classified set — the coverage guard asserts this equals the schema. */
export const CLASSIFIED_TABLES: string[] = [...EXPORTED_TABLES, ...EXCLUDED_TABLES];

// WS1 (#940): +5 — quotes, invoices, invoiceLines, xeroIntegrations, xeroSyncLogs.
// #997: +1 — apiIdempotency (EXCLUDED/ephemeral, the API replay ledger).
// #998: +1 — apiRequestLog (EXCLUDED/ephemeral, the API request log).
// Project-locks removal: -2 — collaborationLocks, collaborationPresence dropped from schema.
// #1003: +2 — oauthClients (EXCLUDED/platform, global DCR registry), oauthAuthorizationCodes
// (EXCLUDED/ephemeral, the one-shot authorization_code hop).
// #1004: +1 — miraKeys (EXCLUDED/ephemeral, Mira's own encrypted-at-rest apiKeys binding).
// #1055: +1 — payments (DIRECT, org-scoped bookkeeping rows against an invoice).
// #1004 follow-up (Mira LLM tool-calling): +3 — miraOrgSettings (DIRECT, per-org
// OpenRouter key + model settings), miraConversations/miraMessages (EXCLUDED/
// ephemeral, live chat transcript).
// #1094 (B2): +1 — pendingOrgJoinRequests (DIRECT, org-scoped join requests,
// same shape as pendingSSOApprovals above).
// #1104 (C6): +1 — orgSetupDismissals (DIRECT, per-user "Finish setup" card
// dismissal — same export posture as notificationDismissals above).
// #1105 (D1): +1 — orgActivationDismissals (DIRECT, per-user "Get started"
// activation-checklist dismissal — same export posture as orgSetupDismissals).
// #1230 (Phase 4): -1 — projectUnlockSessions deleted, no replacement table.
// #1243 (Phase 1, work-layer): +2 — workSignalStates (FILTER, composite-indexed
// only, per-user signal decisions) and workTemplates (DIRECT, org-scoped work
// item templates seeded on a project lifecycle transition).
// #1244 (Phase 2, work-layer): +1 — pushSubscriptions (DIRECT, org-scoped Web
// Push subscription per device; see the table's own schema comment for the
// documented push-send follow-up this phase does NOT wire up).
// #1245 (Phase 3, work-layer): +1 — workItemLinks (DIRECT — join table between
// a work item and any other entity, has its own by_organizationId index).
// #1246 (Phase 4, work-layer): +0 — no new table.
// Customizable dashboard: +1 — dashboardLayouts (DIRECT — per-user
// saved widget-board arrangement, has its own by_organizationId index
// alongside the read path's by_organizationId_userId).
// Custom accessories: +1 — modelCustomAccessories (DIRECT — free-text model-level
// accessory, has its own by_organizationId index).
// UX Phase 13 D72: +1 crewDocuments (DIRECT, own by_organizationId index).
// UX Phase 13 B3: +3 — supplierContacts, supplierDocuments, supplierOrderFiles (all DIRECT, each
// with its own by_organizationId index).
// UX Phase 10 Slice E: +1 — projectTaskLinks (PARENT_JOIN via projectTasks, the approved schema
// has no by_organizationId index).
// UX Phase 14 14b-3 (D76): +1 — maintenanceParts (DIRECT — a part on a maintenance record, has its own
// by_organizationId index).
// Job paperwork (owner decision 2026-12-02): +1 — jobTypePaperwork (DIRECT, the file categories a job type
// requires; has its own by_organizationId index).
// Job types: +1 — jobTypes (DIRECT, an org's renamed / removed / added job types; has its own
// by_organizationId index).
// PostHog export (#1539): +1 — posthogExportCursors (EXCLUDED/platform, the exporter's cursor).
// Scanner run Phase 5: +1 — userScanPreferences (DIRECT, a member's remembered scanner chips;
// has its own by_organizationId index).
// Phone as scanner (FEATUREDOCS/85): +2 — scanSessions, scanSessionEvents (EXCLUDED/ephemeral,
// a live laptop-phone pairing, deleted 24 hours after it ends).
export const EXPECTED_TABLE_COUNT = 141;

/**
 * Assert the classification is internally consistent (no dupes, expected total).
 * Throws with a precise message. Returns the classified set on success.
 */
export function assertClassificationIntegrity(): string[] {
  const seen = new Set<string>();
  const dupes: string[] = [];
  for (const t of CLASSIFIED_TABLES) {
    if (seen.has(t)) dupes.push(t);
    seen.add(t);
  }
  if (dupes.length) {
    throw new Error(`org-export classification has duplicate tables: ${dupes.join(", ")}`);
  }
  if (seen.size !== EXPECTED_TABLE_COUNT) {
    throw new Error(
      `org-export classification covers ${seen.size} tables, expected ${EXPECTED_TABLE_COUNT}. ` +
        `Every schema table must be classified (DIRECT / FILTER / PARENT_JOIN / EXCLUDED).`,
    );
  }
  return CLASSIFIED_TABLES;
}

/**
 * Coverage guard against the live schema table list: throws if any schema table
 * is unclassified, or any classified name is not in the schema.
 */
export function assertCoverage(schemaTables: string[]): void {
  assertClassificationIntegrity();
  const classified = new Set(CLASSIFIED_TABLES);
  const schema = new Set(schemaTables);

  const unclassified = schemaTables.filter((t) => !classified.has(t));
  if (unclassified.length) {
    throw new Error(
      `Unclassified schema table(s) — export would SILENTLY DROP data: ${unclassified.join(", ")}. ` +
        `Add each to scripts/org-export-tables.ts (DIRECT / FILTER / PARENT_JOIN / EXCLUDED).`,
    );
  }
  const phantom = CLASSIFIED_TABLES.filter((t) => !schema.has(t));
  if (phantom.length) {
    throw new Error(
      `Classified table(s) not present in convex/schema.ts (stale classification): ${phantom.join(", ")}.`,
    );
  }
}
