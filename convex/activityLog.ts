import { v } from "convex/values";
import { query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { callerMayRead, requireOrgReadFor } from "./lib/auth";
import { historyType, type HistoryRecordKind } from "./lib/historyType";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { canSeeCrewPay, canSeeJobCost } from "./lib/crewPayVisibility";
import { activityMoneyRedactor, crewDocumentRedactor, crewDocumentRowMember } from "./lib/activityPay";
import { canSeeCrewDocuments } from "./lib/crewDocumentAccess";

/**
 * Native reads for the activity-log SCREENS (Phase 5c audit-read migration). Parity
 * target: src/server/activity-log.ts (getActivityLogs / getEntityActivityLog /
 * exportActivityLogCSV), which read Postgres `activityLog`. Org-scoping only
 * (`requireOrgReadFor(ctx, orgId, "project")`, Phase 5 domain slice #1001) — the
 * server actions gate on `getOrgContext()`, no extra permission, so any org
 * member (or scoped agent) may view the log.
 *
 * Windowing: the list/export queries scan the org's most-recent `SCAN_CAP` rows off
 * the `by_organizationId_createdAt` index (desc) and filter/paginate in JS. This
 * mirrors the export's existing 10k cap and keeps every read bounded (Convex read
 * limits). For these orgs the log fits well within the window; `capped` is returned so
 * the UI/caller can tell when it didn't. Entity lookups use the entity index directly
 * (a single entity's history is always small).
 */

const SCAN_CAP = 10000;

type LogDoc = {
  id: string;
  organizationId: string;
  action: string;
  entityType: string;
  entityId: string;
  entityName: string;
  userId?: string;
  userName: string;
  summary: string;
  details?: unknown;
  metadata?: unknown;
  projectId?: string;
  assetId?: string;
  kitId?: string;
  createdAt?: number;
};

const filterArgs = {
  entityType: v.optional(v.string()),
  action: v.optional(v.string()),
  userId: v.optional(v.string()),
  entityId: v.optional(v.string()),
  projectId: v.optional(v.string()),
  assetId: v.optional(v.string()),
  search: v.optional(v.string()),
  startDateMs: v.optional(v.number()),
  endDateMs: v.optional(v.number()),
  // Phase 4 (#1000, decision 1): filter to (or exclude) entries an API key
  // caused — `true` shows only agent-authored rows (the reviewable set an
  // operator checks after granting write access), `false` shows only
  // human-authored rows, omitted shows both.
  agentAuthored: v.optional(v.boolean()),
};

/** `writeActivityLog` (convex/lib/audit.ts) stamps `metadata.actorType` +
 *  `metadata.apiKeyId` onto every row an agent token caused — this is the read
 *  side of that stamp, so the log can badge/filter agent-authored entries as a
 *  reviewable set (Phase 4, #1000) without a schema change or a new index. */
export function isAgentAuthored(row: { metadata?: unknown }): boolean {
  const metadata = row.metadata;
  return (
    typeof metadata === "object" &&
    metadata !== null &&
    (metadata as Record<string, unknown>).actorType === "apiKey"
  );
}

/** Apply the same predicates Prisma's `where` did, in JS over the scanned window. */
function applyFilters(
  rows: LogDoc[],
  f: {
    entityType?: string;
    action?: string;
    userId?: string;
    entityId?: string;
    projectId?: string;
    assetId?: string;
    search?: string;
    startDateMs?: number;
    endDateMs?: number;
    agentAuthored?: boolean;
  },
): LogDoc[] {
  const search = f.search?.toLowerCase();
  return rows.filter((r) => {
    if (f.entityType && r.entityType !== f.entityType) return false;
    if (f.action && r.action !== f.action) return false;
    if (f.userId && r.userId !== f.userId) return false;
    if (f.entityId && r.entityId !== f.entityId) return false;
    if (f.projectId && r.projectId !== f.projectId) return false;
    if (f.assetId && r.assetId !== f.assetId) return false;
    if (search && !r.summary.toLowerCase().includes(search)) return false;
    if (f.agentAuthored != null && isAgentAuthored(r) !== f.agentAuthored) return false;
    const ts = r.createdAt ?? 0;
    if (f.startDateMs != null && ts < f.startDateMs) return false;
    if (f.endDateMs != null && ts > f.endDateMs) return false;
    return true;
  });
}

/** The org's most-recent rows off the createdAt index, newest first, bounded. */
async function scanWindow(ctx: QueryCtx, orgId: string): Promise<LogDoc[]> {
  return (await ctx.db
    .query("activityLogs")
    .withIndex("by_organizationId_createdAt", (q) => q.eq("organizationId", orgId))
    .order("desc")
    .take(SCAN_CAP)) as unknown as LogDoc[];
}

/** Join the Convex `users` mirror for {id,name,image}; null when absent (Prisma parity). */
async function attachUsers<R extends LogDoc>(ctx: QueryCtx, rows: R[]) {
  const ids = [...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))];
  const entries = await Promise.all(
    ids.map(async (uid) => {
      const u = await ctx.db.query("users").withIndex("by_cuid", (q) => q.eq("id", uid)).first();
      return [uid, u] as const;
    }),
  );
  const byId = new Map(entries);
  return rows.map((r) => {
    const u = r.userId ? byId.get(r.userId) : undefined;
    return {
      ...r,
      // Match the serialized Prisma Date shape (ISO string) so the screen renders
      // identically on either read path.
      createdAt: new Date(r.createdAt ?? 0).toISOString(),
      user: u ? { id: u.id, name: u.name, image: u.image ?? null } : null,
    };
  });
}

/**
 * Redact a page of rows for the live caller: money in a field diff only for a caller who sees it (pay by the pay
 * line, job cost by the job-cost rule), and a crew DOCUMENT row's `details` (label, kind, expiry) only for a caller
 * who passes `canSeeCrewDocuments` for the row's member (lib/activityPay.ts). The service identity (the CSV action)
 * is no user session, so it fails the document rule: the export never carries them.
 */
async function redactRows<R extends LogDoc>(ctx: QueryCtx, orgId: string, rows: R[]): Promise<R[]> {
  const [pay, jobCost] = await Promise.all([canSeeCrewPay(ctx, orgId), canSeeJobCost(ctx, orgId)]);
  const money = activityMoneyRedactor({ pay, jobCost });
  const owners = [...new Set(rows.map(crewDocumentRowMember).filter((m): m is string => typeof m === "string"))];
  const visible = new Set<string>();
  for (const id of owners) {
    const member = await ctx.db.query("crewMembers").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (member && member.organizationId === orgId && (await canSeeCrewDocuments(ctx, orgId, member))) visible.add(id);
  }
  const documents = crewDocumentRedactor(visible);
  return rows.map((r) => documents(money(r)));
}

export const list = query({
  args: {
    orgId: v.string(),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
    sort: v.optional(v.string()),
    order: v.optional(v.union(v.literal("asc"), v.literal("desc"))),
    ...filterArgs,
  },
  handler: async (ctx, args) => {
    await requireOrgReadFor(ctx, args.orgId, "project"); // Phase 5 domain slice (#1001)
    const page = args.page ?? 1;
    const pageSize = args.pageSize ?? 50;
    const sort = args.sort ?? "createdAt";
    const order = args.order ?? "desc";

    const window = await scanWindow(ctx, args.orgId);
    const filtered = applyFilters(window, args);

    // Sort. The window is already createdAt-desc; honor other sort keys in JS.
    if (sort === "createdAt") {
      if (order === "asc") filtered.reverse();
    } else {
      filtered.sort((a, b) => {
        const av = String((a as unknown as Record<string, unknown>)[sort] ?? "");
        const bv = String((b as unknown as Record<string, unknown>)[sort] ?? "");
        return order === "asc" ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }

    const total = filtered.length;
    const pageRows = filtered.slice((page - 1) * pageSize, (page - 1) * pageSize + pageSize);
    const items = await attachUsers(ctx, await redactRows(ctx, args.orgId, pageRows));

    return {
      items,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
      capped: window.length >= SCAN_CAP,
    };
  },
});

export const listByEntity = query({
  args: {
    orgId: v.string(),
    entityType: v.string(),
    entityId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { orgId, entityType, entityId, limit }) => {
    await requireOrgReadFor(ctx, orgId, "project"); // Phase 5 domain slice (#1001)
    const rows = (await ctx.db
      .query("activityLogs")
      .withIndex("by_organizationId_entityType_entityId", (q) =>
        q.eq("organizationId", orgId).eq("entityType", entityType).eq("entityId", entityId),
      )
      .collect()) as unknown as LogDoc[];
    rows.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
    const total = rows.length;
    const items = await attachUsers(ctx, await redactRows(ctx, orgId, rows.slice(0, limit ?? 5)));
    return { items, total };
  },
});

/**
 * A People record's History (BK-P): the record's own audit rows PLUS the rows of the things that hang off it, each with a
 * DERIVED type word (`lib/historyType.ts`, never stored): a client's jobs and invoices, a crew member's calls and time
 * entries, a supplier's orders. Bounded on every axis (related records, rows per record, rows returned; `truncated` says
 * when a cap bit), newest first, every related row reached by an org-prefixed index and org-checked. Gated on the record's
 * own resource read plus the role (`callerMayRead`); a client's invoice rows (their summaries carry amounts) exist only
 * for a caller who sees job cost, and field-diff money goes through the same `redactRows` as every other log read.
 */
const RELATED_MAX = 40;
const ROWS_PER_RELATED = 8;
const HISTORY_MAX = 200;
const KIND_RESOURCE = { client: "client", crew: "crew", supplier: "supplier", order: "supplier" } as const;

async function entityRows(ctx: QueryCtx, orgId: string, entityType: string, entityId: string, take: number): Promise<LogDoc[]> {
  return (await ctx.db
    .query("activityLogs")
    .withIndex("by_organizationId_entityType_entityId", (q) => q.eq("organizationId", orgId).eq("entityType", entityType).eq("entityId", entityId))
    .order("desc")
    .take(take)) as unknown as LogDoc[];
}

/** The ids of what hangs off a record, as `[entityType, id]` pairs, capped (and whether the cap bit). */
async function relatedEntities(ctx: QueryCtx, orgId: string, kind: HistoryRecordKind, id: string, money: boolean): Promise<{ pairs: [string, string][]; truncated: boolean }> {
  const pairs: [string, string][] = [];
  let truncated = false;
  const add = (type: string, rows: { id: string; organizationId?: string }[]) => {
    for (const r of rows.filter((x) => x.organizationId === orgId)) {
      if (pairs.length >= RELATED_MAX) { truncated = true; return; }
      pairs.push([type, r.id]);
    }
  };
  if (kind === "client") {
    add("project", await ctx.db.query("projects").withIndex("by_clientId", (q) => q.eq("clientId", id)).take(RELATED_MAX + 1));
    if (money) add("invoice", await ctx.db.query("invoices").withIndex("by_clientId", (q) => q.eq("clientId", id)).take(RELATED_MAX + 1));
  } else if (kind === "crew") {
    add("crew_assignment", await ctx.db.query("crewAssignments").withIndex("by_crewMemberId", (q) => q.eq("crewMemberId", id)).order("desc").take(RELATED_MAX + 1));
    add("crew_time_entry", await ctx.db.query("crewTimeEntries").withIndex("by_crewMemberId", (q) => q.eq("crewMemberId", id)).order("desc").take(RELATED_MAX + 1));
  } else if (kind === "supplier") {
    add("supplierOrder", await ctx.db.query("supplierOrders").withIndex("by_organizationId_supplierId", (q) => q.eq("organizationId", orgId).eq("supplierId", id)).order("desc").take(RELATED_MAX + 1));
  }
  return { pairs, truncated };
}

const OWN_TYPE = { client: "client", crew: "crew_member", supplier: "supplier", order: "supplierOrder" } as const;

export const recordHistory = query({
  args: { orgId: v.string(), kind: v.union(v.literal("client"), v.literal("crew"), v.literal("supplier"), v.literal("order")), id: v.string() },
  handler: async (ctx, { orgId, kind, id }) => {
    const resource = KIND_RESOURCE[kind];
    await requireOrgReadFor(ctx, orgId, resource);
    if (!(await callerMayRead(ctx, orgId, resource))) return null;
    const table = { client: "clients", crew: "crewMembers", supplier: "suppliers", order: "supplierOrders" }[kind] as "clients" | "crewMembers" | "suppliers" | "supplierOrders";
    const owner = await ctx.db.query(table).withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!owner || (owner as { organizationId?: string }).organizationId !== orgId) return null;

    const money = await canSeeJobCost(ctx, orgId);
    const { pairs, truncated } = await relatedEntities(ctx, orgId, kind, id, money);
    const rows: LogDoc[] = await entityRows(ctx, orgId, OWN_TYPE[kind], id, HISTORY_MAX);
    for (const [type, rid] of pairs) rows.push(...(await entityRows(ctx, orgId, type, rid, ROWS_PER_RELATED)));
    rows.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
    const top = rows.slice(0, HISTORY_MAX);
    const typed = (await redactRows(ctx, orgId, top)).map((r) => ({ ...r, type: historyType(kind, r) }));
    return { items: await attachUsers(ctx, typed), truncated: truncated || rows.length > HISTORY_MAX };
  },
});

/**
 * The job Overview's Recent lines (UX Phase 7): the newest audit rows that
 * touched one project (any entity carrying its `projectId`), BOUNDED — the
 * Overview is the landing tab, so this is a live read on every job open and
 * must never read a project's whole history (as `listByEntity` does).
 * `by_organizationId_projectId` scopes by org IN the index; newest first.
 */
const RECENT_FOR_PROJECT_MAX = 20;
export const recentForProject = query({
  args: { orgId: v.string(), projectId: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { orgId, projectId, limit }) => {
    await requireOrgReadFor(ctx, orgId, "project");
    const take = Math.min(Math.max(Math.floor(limit ?? 4), 1), RECENT_FOR_PROJECT_MAX);
    const rows = (await ctx.db
      .query("activityLogs")
      .withIndex("by_organizationId_projectId", (q) => q.eq("organizationId", orgId).eq("projectId", projectId))
      .order("desc")
      .take(take)) as unknown as LogDoc[];
    return { items: await attachUsers(ctx, await redactRows(ctx, orgId, rows)) };
  },
});

const ASSET_HISTORY_MAX = 50;

/**
 * `Where it has been` (warehouse job row / unit ⋯): one asset's newest audit rows and the jobs it was on, newest
 * first, BOUNDED (at most `ASSET_HISTORY_MAX` of each). Org-checked: `by_organizationId_assetId` scopes by org in
 * the index, the asset itself is org-checked, and each job / line is org-checked (their indexes are global). Money
 * in a row's field diff is redacted exactly as every other activity read (`redactRows`); the jobs list needs
 * project read.
 */
export const assetHistory = query({
  args: { orgId: v.string(), assetId: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { orgId, assetId, limit }) => {
    await requireOrgReadFor(ctx, orgId, "asset");
    const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", assetId)).unique();
    if (!asset || asset.organizationId !== orgId) return null;
    const take = Math.min(Math.max(Math.floor(limit ?? 20), 1), ASSET_HISTORY_MAX);
    const rows = (await ctx.db
      .query("activityLogs")
      .withIndex("by_organizationId_assetId", (q) => q.eq("organizationId", orgId).eq("assetId", assetId))
      .order("desc")
      .take(take)) as unknown as LogDoc[];
    const items = await attachUsers(ctx, await redactRows(ctx, orgId, rows));
    const jobs = (await callerMayRead(ctx, orgId, "project")) ? await jobsForAsset(ctx, orgId, assetId, take) : [];
    return { assetTag: asset.assetTag, items, jobs };
  },
});

async function jobsForAsset(ctx: QueryCtx, orgId: string, assetId: string, take: number) {
  const units = (await ctx.db.query("projectLineItemUnits").withIndex("by_assetId", (q) => q.eq("assetId", assetId)).order("desc").take(take)).filter((u) => u.organizationId === orgId);
  const jobs = await Promise.all(units.map(async (u) => {
    const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", u.lineItemId)).unique();
    if (!line || line.organizationId !== orgId) return null;
    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", line.projectId)).unique();
    if (!project || project.organizationId !== orgId || project.isTemplate === true) return null;
    return {
      projectId: project.id, projectNumber: project.projectNumber, name: project.name, status: project.status ?? null,
      checkedOutAt: u.checkedOutAt ?? null, returnedAt: u.returnedAt ?? null, returnCondition: u.returnCondition ?? null,
    };
  }));
  return jobs.filter((j): j is NonNullable<typeof j> => j !== null);
}

/** Raw rows for CSV export (newest-first). CSV assembly stays server-side. */
export const exportRows = query({
  args: { orgId: v.string(), ...filterArgs },
  handler: async (ctx, args) => {
    await requireOrgReadFor(ctx, args.orgId, "project"); // Phase 5 domain slice (#1001)
    const window = await scanWindow(ctx, args.orgId);
    const filtered = applyFilters(window, args);
    // The CSV export calls this with the service identity, which passes the project read and sees money:
    // `exportActivityLogCSV` redacts money for its real caller (`callerSeesCrewPay`). Crew-document details
    // fail closed here (the service identity is no user session), so the export never carries them.
    const redacted = await redactRows(ctx, args.orgId, filtered);
    return redacted.map((r) => ({
      ...r,
      createdAt: new Date(r.createdAt ?? 0).toISOString(),
    }));
  },
});

// ─── agentOps annotations (Phase 5 domain slice, #1001) ──────────────────────
export const agentOps: AgentOpsAnnotations = {
  list: { summary: "Filtered, sorted, paginated org activity log.", danger: "low", mcpTier: 2 },
  listByEntity: { summary: "Activity log entries for one entity (e.g. a project or asset).", danger: "low", mcpTier: 2 },
  recordHistory: { summary: "A client / crew / supplier / supplier-order record's history: its own rows plus its jobs' / calls' / orders' rows, each with a derived type word (bounded, newest first).", danger: "low", mcpTier: 3 },
  recentForProject: { summary: "The newest few activity log entries touching one project (bounded, newest first).", danger: "low", mcpTier: 3 },
  assetHistory: { summary: "One asset's newest audit rows and the jobs it was on (bounded, newest first).", danger: "low", mcpTier: 3 },
  exportRows: { summary: "Raw activity log rows for CSV export, org-scoped and filtered.", danger: "low", mcpTier: 3 },
};
