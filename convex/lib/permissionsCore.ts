/**
 * Isomorphic RBAC core — the pure permission logic shared by the Next.js server
 * (`src/lib/permissions.ts` re-exports it) AND Convex functions.
 *
 * This file MUST stay import-free / side-effect-free so it bundles cleanly into
 * BOTH the Next build and the Convex deployment. Do NOT add Prisma, Node, browser,
 * or `@/`-aliased imports here — Convex's bundler resolves only relative paths and
 * packages, and any server-only dependency would break the Convex push.
 *
 * Why it lives under convex/lib: the Phase 1 `requireOrgPermission` guard
 * (convex/lib/auth.ts) imports it with a plain relative path, while `src/` reaches
 * it the same way the codebase already imports `convex/_generated` (relative).
 * One source of truth for "role Z can do action A on resource R".
 *
 * The UI-only registry (PERMISSION_REGISTRY) and display labels (roleLabels) stay
 * in src/lib/permissions.ts — Convex never needs them.
 */

export const RESOURCES = [
  "asset",
  "bulkAsset",
  "model",
  "kit",
  "project",
  "client",
  "warehouse",
  "testTag",
  "maintenance",
  "location",
  "document",
  "orgSettings",
  "orgMembers",
  "supplier",
  "subHire",
  "crew",
  "reports",
  "checkItem",
  "invoice",
  // Work-layer phase 1 (#1243) — added ADDITIVELY: apiKeys.scopes is a frozen
  // stored string (never re-validated after mint/OAuth-consent), so task
  // operations accept `work:X` OR `project:X` during the transition rather
  // than repointing wholesale, which would MISSING_SCOPE every issued key,
  // OAuth grant and cached Mira key. 19 -> 20.
  "work",
] as const;

export type Resource = (typeof RESOURCES)[number];

export type Action = string;

/** Full permission map: resource -> array of allowed actions */
export type PermissionMap = Partial<Record<Resource, readonly string[]>>;

// ─── Built-in role defaults ─────────────────────────────────────────────────

const ALL_ASSET = ["create", "read", "update", "delete", "import", "export"] as const;
const ALL_CRUD = ["create", "read", "update", "delete"] as const;
const ALL_PROJECT = ["create", "read", "update", "delete", "manage_line_items", "generate_documents"] as const;
// WS1 (#940) — quote publish + invoice create/issue/void, and the Xero push +
// connection-management actions gated alongside them (one resource for the
// whole finance surface, not a separate "xero" resource — the actions ARE the
// granularity: xero_manage is the connect/disconnect/settings action, distinct
// from xero_push which just sends an already-issued invoice).
// record_payment/void_payment (#1055) — recording/voiding a payment against an
// invoice is bookkeeping on the same resource, not a separate "payment"
// resource (mirrors why Xero push/manage live here instead of their own).
const ALL_INVOICE = [
  "create", "read", "update", "delete", "publish", "issue", "void", "xero_push", "xero_manage",
  "record_payment", "void_payment",
] as const;

export const rolePermissions: Record<string, PermissionMap> = {
  owner: {
    asset: ALL_ASSET,
    bulkAsset: ALL_CRUD,
    model: ALL_ASSET,
    kit: ALL_CRUD,
    project: ALL_PROJECT,
    client: ALL_CRUD,
    warehouse: ["read", "check_out", "check_in", "scan", "close"],
    testTag: ["create", "read", "update", "delete", "quick_test", "generate_reports"],
    maintenance: ALL_CRUD,
    location: ALL_CRUD,
    document: ["read", "generate", "send"],
    orgSettings: ["read", "update"],
    orgMembers: ["read", "invite", "update_role", "remove"],
    supplier: ALL_CRUD,
    subHire: ALL_CRUD,
    crew: ALL_CRUD,
    reports: ["view", "export", "create", "delete"],
    checkItem: ALL_CRUD,
    invoice: ALL_INVOICE,
    work: ALL_CRUD,
  },
  admin: {
    asset: ALL_ASSET,
    bulkAsset: ALL_CRUD,
    model: ALL_ASSET,
    kit: ALL_CRUD,
    project: ALL_PROJECT,
    client: ALL_CRUD,
    warehouse: ["read", "check_out", "check_in", "scan", "close"],
    testTag: ["create", "read", "update", "delete", "quick_test", "generate_reports"],
    maintenance: ALL_CRUD,
    location: ALL_CRUD,
    document: ["read", "generate", "send"],
    orgSettings: ["read", "update"],
    orgMembers: ["read", "invite", "update_role", "remove"],
    supplier: ALL_CRUD,
    subHire: ALL_CRUD,
    crew: ALL_CRUD,
    reports: ["view", "export", "create", "delete"],
    checkItem: ALL_CRUD,
    invoice: ALL_INVOICE,
    work: ALL_CRUD,
  },
  manager: {
    asset: ["create", "read", "update", "import", "export"],
    bulkAsset: ["create", "read", "update"],
    model: ["create", "read", "update", "import", "export"],
    kit: ["create", "read", "update"],
    project: ["create", "read", "update", "manage_line_items", "generate_documents"],
    client: ["create", "read", "update"],
    warehouse: ["read", "check_out", "check_in", "scan", "close"],
    testTag: ["create", "read", "update", "quick_test", "generate_reports"],
    maintenance: ["create", "read", "update"],
    location: ["create", "read", "update"],
    document: ["read", "generate", "send"],
    orgSettings: ["read"],
    orgMembers: ["read"],
    supplier: ["create", "read", "update"],
    subHire: ["create", "read", "update"],
    crew: ["create", "read", "update"],
    reports: ["view", "export", "create", "delete"],
    checkItem: ALL_CRUD,
    // No delete/void/xero_manage for manager — voiding an issued invoice and
    // connecting/disconnecting Xero stay owner/admin-only. record_payment is
    // included (bookkeeping, same tier as issue/xero_push); void_payment is
    // not (correcting a recorded payment stays owner/admin-only, same as
    // void/delete).
    invoice: ["create", "read", "update", "publish", "issue", "xero_push", "record_payment"],
    work: ALL_CRUD,
  },
  member: {
    asset: ["create", "read", "update"],
    bulkAsset: ["create", "read", "update"],
    model: ["create", "read", "update"],
    kit: ["read"],
    project: ["create", "read", "update", "manage_line_items", "generate_documents"],
    client: ["create", "read", "update"],
    warehouse: ["read", "check_out", "check_in", "scan"],
    testTag: ["create", "read", "update", "quick_test"],
    maintenance: ["create", "read", "update"],
    location: ["read"],
    document: ["read", "generate"],
    orgSettings: [],
    orgMembers: ["read"],
    supplier: ["read"],
    subHire: ["create", "read"],
    crew: ["read"],
    reports: ["view"],
    checkItem: ["read"],
    invoice: ["create", "read"],
    work: ["create", "read", "update"],
  },
  // `staff` role removed (Wave 2) — was a duplicate of `member` with identical
  // permissions. Existing `staff` members are migrated to `member` via the
  // consolidate-staff-role migration. Better Auth's memberRoleHierarchy and
  // sso-provisioning ROLE_HIERARCHY no longer list it. UI dropdowns no longer
  // offer it.
  warehouse: {
    asset: ["read"],
    bulkAsset: ["read"],
    model: ["read"],
    kit: ["read"],
    project: ["read"],
    client: ["read"],
    warehouse: ["read", "check_out", "check_in", "scan", "close"],
    testTag: ["read"],
    // "create" added so the warehouse role can use "Report Issue" on the
    // deploy/return tabs (FEATUREDOCS/64) — the role otherwise had no write
    // access to the maintenance resource. "update" added separately (WS6 #945)
    // so floor staff can tick off recurring preventative-maintenance cycles
    // (convex/maintenanceCheckoffWrites.ts gates on maintenance:update) — a real
    // workshop task, not an office one. Still no delete: warehouse can't remove
    // maintenance records, only raise/check off them.
    maintenance: ["read", "create", "update"],
    location: ["read"],
    document: ["read"],
    orgSettings: [],
    orgMembers: [],
    supplier: ["read"],
    subHire: ["read"],
    crew: ["read"],
    reports: ["view"],
    checkItem: ["read"],
    invoice: ["read"],
    // The reason this resource exists (design §10.5): the warehouse role held
    // project:["read"] only, so an ops lead could see their own work items
    // but never complete one — work:update closes that gap.
    work: ["create", "read", "update"],
  },
  viewer: {
    asset: ["read"],
    bulkAsset: ["read"],
    model: ["read"],
    kit: ["read"],
    project: ["read"],
    client: ["read"],
    warehouse: [],
    testTag: ["read"],
    maintenance: ["read"],
    location: ["read"],
    document: ["read"],
    orgSettings: [],
    orgMembers: [],
    supplier: ["read"],
    subHire: ["read"],
    crew: ["read"],
    reports: ["view"],
    checkItem: ["read"],
    invoice: ["read"],
    work: ["read"],
  },
};

/**
 * The action that means "see it" on a resource. Every resource calls it `read`
 * except `reports`, which calls it `view`. The read guards (`requireOrgReadFor`,
 * `callerMayRead`) and the API registry generator ask this, so a read of
 * reports is checked against `reports:view` (the scope every preset grants and
 * every role holds) rather than a `reports:read` nobody has.
 */
const READ_ACTION_OVERRIDES: Partial<Record<Resource, string>> = { reports: "view" };

export function readActionFor(resource: Resource): string {
  return READ_ACTION_OVERRIDES[resource] ?? "read";
}

/**
 * Check if a built-in role has a specific permission. Custom roles were removed
 * (only built-in roles remain); an unknown role string (incl. any legacy "custom:…")
 * resolves to no permissions — fail closed.
 */
export function hasPermission(
  role: string,
  resource: Resource,
  action: string,
): boolean {
  // Owner always has all permissions (safety net)
  if (role === "owner") {
    return true;
  }

  // Built-in role: use static map. Unknown role → no permissions.
  const perms = rolePermissions[role];
  if (!perms) return false;
  return perms[resource]?.includes(action) ?? false;
}

/**
 * Check if a permission map has ANY write permission (create/update/delete).
 * Used to determine if a user is effectively read-only.
 */
export function isReadOnly(permissions: PermissionMap): boolean {
  for (const resource of RESOURCES) {
    const actions = permissions[resource];
    if (!actions) continue;
    for (const action of actions) {
      if (action !== "read" && action !== "view") return false;
    }
  }
  return true;
}

/** All org roles in hierarchy order */
export const ORG_ROLES = ["owner", "admin", "manager", "member", "viewer"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

/** Built-in roles that can be assigned (excludes owner — owner is transferred) */
export const ASSIGNABLE_BUILT_IN_ROLES = ["admin", "manager", "member", "viewer"] as const;

/**
 * Roles with manager-or-above standing (owner/admin/manager) — the single source of
 * truth for the "cost + margin visible to manager+ only" gate (WS10 #949 labour
 * charge rates & margin; POLICY.md R-8.4.4 one definition, read everywhere). Shared
 * by the Convex-side field strip (`convex/crewRoles.ts` `listForSettings`) and the
 * client-side `useIsManagerPlus()` hook (`src/lib/use-permissions.ts`) so the two
 * can never disagree about who counts as "manager+".
 */
const MANAGER_PLUS_ROLES = new Set(["owner", "admin", "manager"]);

export function isManagerPlusRole(role: string | null | undefined): boolean {
  return role != null && MANAGER_PLUS_ROLES.has(role);
}

/** Check if a role string is a built-in role */
export function isBuiltInRole(role: string): boolean {
  return role in rolePermissions;
}

// ─── Org-scoped RBAC decision (native read layer) ───────────────────────────
//
// The PURE decision behind the Convex `requireOrgPermission` guard. Keeping it
// here (isomorphic, import-free) means the Convex guard and the server-action
// path (`requirePermission`) share the SAME logic — so a unit test on this
// function IS the RBAC parity test between native reads and server actions.
//
// The ctx/db plumbing (resolve identity, look up the member row by (org,user)
// with .first(), look up + org-scope the custom role, JSON.parse its permissions)
// lives in convex/lib/auth.ts and feeds resolved inputs to this function.

/** Minimal auth shape — mirrors ConvexAuthContext without importing convex/server.
 *  `agent` (an API-key-minted token) is deliberately handled by the SAME branch as
 *  `user`: an agent gets exactly the acting human's RBAC, no more. The key's scopes
 *  are the *other* half of the intersection and are enforced separately by
 *  `requireAgentScope` — never by widening this decision. */
export type OrgPermissionAuth =
  | { kind: "service" }
  | { kind: "user" | "agent"; userId: string; orgId: string | null }
  | null;

export type OrgPermissionDecision =
  | "allow"
  | "deny:unauthenticated"
  | "deny:org-mismatch"
  | "deny:not-member"
  | "deny:insufficient";

export interface OrgPermissionInput {
  auth: OrgPermissionAuth;
  /** Org the query is being asked to read. */
  requestedOrgId: string;
  /** The caller's member row for (requestedOrgId, userId), or null if none. */
  member: { role: string } | null;
}

/**
 * Decide whether the caller may perform `action` on `resource` within
 * `requestedOrgId`. Service identity bypasses (the trusted backend already ran
 * requirePermission). A user must (a) match the requested org, (b) be a member,
 * and (c) pass hasPermission for their role.
 */
export function decideOrgPermission(
  input: OrgPermissionInput,
  resource: Resource,
  action: string,
): OrgPermissionDecision {
  const { auth, requestedOrgId, member } = input;
  if (!auth) return "deny:unauthenticated";
  if (auth.kind === "service") return "allow"; // trusted server already authorized
  if (!auth.orgId || auth.orgId !== requestedOrgId) return "deny:org-mismatch";
  if (!member) return "deny:not-member";
  return hasPermission(member.role, resource, action)
    ? "allow"
    : "deny:insufficient";
}
