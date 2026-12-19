import { v } from "convex/values";
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgReadFor } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { canSeeCrewPay, canSeeJobCost } from "./lib/crewPayVisibility";
import { memberRowRedactor } from "./lib/crewMemberRedaction";
import { clientFacts, inClientSegment, CLIENT_SEGMENT_KEYS, type ClientFacts, type ClientSegmentKey } from "./lib/clientListFacts";
import {
  CREW_SEGMENT_KEYS,
  CREW_STATUS_RANK,
  DAY_MS,
  crewMemberFacts,
  dayNumber,
  groupCallsByMember,
  inCrewSegment,
  type CrewMemberFacts,
  type CrewSegmentKey,
} from "./lib/crewListFacts";
import { compareValues, matchesSearch, paginateItems } from "./lib/listQuery";
import { loadOrgProjects } from "./lib/orgProjects";
import { collectCapped } from "./lib/pagination";
import { resolveNow } from "./lib/projectSegments";
import { isOnHire, returnLateDays } from "./lib/orderHireState";
import { query } from "./lib/functions";

/**
 * The People lists (UX Phase 13, spec §9f): Crew, Clients, Suppliers, each as ONE
 * `*Page` read (rows + their derived facts) and ONE `*SegmentCounts` read, so the
 * strip and the table cannot disagree. Everything derived is a pure function in
 * `convex/lib/{crewListFacts,clientListFacts}.ts`; nothing here is stored.
 *
 * Bounds: rosters (crew, clients, suppliers) and calls/orders/invoices are read with
 * `collectCapped` and surface `truncated`; calls are read over a window
 * (`CALL_LOOKBACK_DAYS` back, `CALL_HORIZON_DAYS` ahead) by `by_organizationId_startDate`,
 * so a call that began earlier than the lookback and runs on is out of scope.
 * Money follows ONE rule (`canSeeJobCost`): absent, never zero, and never a sort key.
 */

export const agentOps: AgentOpsAnnotations = {
  crewPage: { summary: "The Crew list: a page of members with derived status, next call and days this week (rates only for callers who see crew pay).", danger: "low", mcpTier: 3 },
  crewSegmentCounts: { summary: "Counts for the Crew list's strip (all, available this week, on a job, unconfirmed, inactive).", danger: "low", mcpTier: 3 },
  clientPage: { summary: "The Clients list: a page of clients with open jobs and (with invoice access) quoted / outstanding / overdue.", danger: "low", mcpTier: 3 },
  clientSegmentCounts: { summary: "Counts for the Clients list's strip.", danger: "low", mcpTier: 3 },
  supplierPage: { summary: "The Suppliers list: a page of suppliers with open orders and (with invoice access) spend this year.", danger: "low", mcpTier: 3 },
  supplierSegmentCounts: { summary: "Counts for the Suppliers list's strip.", danger: "low", mcpTier: 3 },
};

const ROSTER_CAP = 5000;
const UNDATED_CAP = 1000;
const CALL_LOOKBACK_DAYS = 60;
const CALL_HORIZON_DAYS = 90;
const MAX_PAGE = 100;

const sortOrder = v.optional(v.union(v.literal("asc"), v.literal("desc")));
const strs = v.optional(v.array(v.string()));

function pageArgs(a: { page?: number; pageSize?: number }) {
  const page = Math.max(1, Math.floor(a.page ?? 1));
  const pageSize = Math.min(MAX_PAGE, Math.max(1, Math.floor(a.pageSize ?? 25)));
  return { page, pageSize };
}

const dir = (o: "asc" | "desc" | undefined): 1 | -1 => (o === "desc" ? -1 : 1);
const pickIn = (values: string[] | undefined, v: string | null | undefined) => !values?.length || (v != null && values.includes(v));

// ─── Crew ────────────────────────────────────────────────────────────────

const DEAD_CALL_STATUSES = new Set(["CANCELLED", "DECLINED"]);

/** The org's CANCELLED jobs among the projects these calls sit on (dead calls need no lookup). */
async function cancelledProjectIds(ctx: QueryCtx, orgId: string, calls: Doc<"crewAssignments">[]): Promise<Set<string>> {
  const ids = [...new Set(calls.filter((c) => !DEAD_CALL_STATUSES.has(c.status ?? "PENDING")).map((c) => c.projectId))];
  const projects = await Promise.all(ids.map((id) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first()));
  return new Set(projects.filter((p) => p != null && p.organizationId === orgId && p.status === "CANCELLED").map((p) => p!.id));
}

async function loadCrew(ctx: QueryCtx, orgId: string, nowArg: number | undefined) {
  const now = resolveNow(nowArg);
  const today = dayNumber(now);
  const from = (today - CALL_LOOKBACK_DAYS) * DAY_MS;
  const to = (today + CALL_HORIZON_DAYS) * DAY_MS;
  const [members, dated, undated] = await Promise.all([
    collectCapped(ctx.db.query("crewMembers").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)), ROSTER_CAP),
    collectCapped(
      ctx.db.query("crewAssignments").withIndex("by_organizationId_startDate", (q) => q.eq("organizationId", orgId).gte("startDate", from).lte("startDate", to)),
      ROSTER_CAP,
    ),
    // Undated calls (no start date) sort BEFORE every number in the same index: `< 0` is exactly them.
    collectCapped(ctx.db.query("crewAssignments").withIndex("by_organizationId_startDate", (q) => q.eq("organizationId", orgId).lt("startDate", 0)), UNDATED_CAP),
  ]);
  const allCalls = [...dated.rows, ...undated.rows];
  const cancelledJobs = await cancelledProjectIds(ctx, orgId, allCalls);
  // A call on a CANCELLED job is not a booking: it never makes a person Unconfirmed, On a job,
  // their Next call or a clash (the calendar feeds drop it the same way, FEATUREDOCS/31).
  const calls = { rows: allCalls.filter((c) => !cancelledJobs.has(c.projectId)), truncated: dated.truncated || undated.truncated };
  const byMember = groupCallsByMember(calls.rows.map((c) => ({ id: c.id, crewMemberId: c.crewMemberId, projectId: c.projectId, status: c.status, startDate: c.startDate, endDate: c.endDate })));
  const facts = new Map<string, CrewMemberFacts>();
  for (const m of members.rows) facts.set(m.id, crewMemberFacts(m, byMember.get(m.id) ?? [], today));
  return { members: members.rows, facts, today, truncated: members.truncated || calls.truncated };
}

const CREW_SORTS = new Set(["name", "status", "next", "week", "rate", "type", "phone", "email", "department"]);

type CrewSortFn = (m: Doc<"crewMembers">, f: CrewMemberFacts, pay: boolean) => unknown;
const crewByName: CrewSortFn = (m) => `${m.lastName} ${m.firstName}`.toLowerCase();
const CREW_SORT_VALUE: Record<string, CrewSortFn> = {
  status: (_m, f) => CREW_STATUS_RANK[f.status],
  next: (_m, f) => f.next?.startDay ?? Number.POSITIVE_INFINITY,
  week: (_m, f) => f.daysThisWeek,
  // A hidden field is not a sort key: without crew pay the rate sorts as blank.
  rate: (m, _f, pay) => (pay ? m.defaultDayRate ?? null : null),
  type: (m) => m.type ?? "",
  phone: (m) => m.phone ?? "",
  email: (m) => m.email ?? "",
  department: (m) => m.department ?? "",
  name: crewByName,
};
const crewSortValue = (m: Doc<"crewMembers">, f: CrewMemberFacts, key: string, pay: boolean): unknown => (CREW_SORT_VALUE[key] ?? crewByName)(m, f, pay);

export const crewPage = query({
  args: {
    orgId: v.string(),
    now: v.optional(v.number()),
    segment: v.optional(v.string()),
    search: v.optional(v.string()),
    typeIn: strs,
    departmentIn: strs,
    roleIn: strs,
    /** Derived list statuses (UNCONFIRMED / ON_JOB / AVAILABLE / ON_LEAVE / INACTIVE). */
    statusIn: strs,
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
    sortBy: v.optional(v.string()),
    sortOrder,
  },
  handler: async (ctx, a) => {
    await requireOrgReadFor(ctx, a.orgId, "crew");
    const { page, pageSize } = pageArgs(a);
    const seg = (CREW_SEGMENT_KEYS as readonly string[]).includes(a.segment ?? "") ? (a.segment as CrewSegmentKey) : "all";
    const [{ members, facts, today, truncated }, roles, redact, pay] = await Promise.all([
      loadCrew(ctx, a.orgId, a.now),
      collectCapped(ctx.db.query("crewRoles").withIndex("by_organizationId", (q) => q.eq("organizationId", a.orgId)), 500),
      memberRowRedactor(ctx, a.orgId),
      canSeeCrewPay(ctx, a.orgId),
    ]);
    const roleMap = new Map(roles.rows.map((r) => [r.id, r]));
    const sortBy = CREW_SORTS.has(a.sortBy ?? "") ? (a.sortBy as string) : "status";
    const filtered = members.filter((m) => {
      const f = facts.get(m.id)!;
      // A status word (On leave, Inactive…) is its own door: it overrides the `all` segment's exclusion of Inactive.
      const wantsStatus = !!a.statusIn?.length;
      if (!(wantsStatus && seg === "all") && !inCrewSegment(f, seg)) return false;
      if (wantsStatus && !a.statusIn!.includes(f.status)) return false;
      if (!pickIn(a.typeIn, m.type) || !pickIn(a.departmentIn, m.department) || !pickIn(a.roleIn, m.crewRoleId)) return false;
      return !a.search || matchesSearch([m.firstName, m.lastName, m.email, m.phone, m.department, roleMap.get(m.crewRoleId ?? "")?.name, ...(m.tags ?? [])], a.search);
    });
    const sorted = [...filtered].sort(
      (x, y) =>
        compareValues(crewSortValue(x, facts.get(x.id)!, sortBy, pay), crewSortValue(y, facts.get(y.id)!, sortBy, pay), dir(a.sortOrder)) ||
        compareValues(crewSortValue(x, facts.get(x.id)!, "name", pay), crewSortValue(y, facts.get(y.id)!, "name", pay), 1),
    );
    const { items: pageRows, total, totalPages } = paginateItems(sorted, page, pageSize);
    const projectIds = [...new Set(pageRows.map((m) => facts.get(m.id)!.next?.projectId).filter((id): id is string => !!id))];
    const projects = new Map<string, { id: string; projectNumber: string; name: string }>();
    for (const id of projectIds) {
      const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first();
      if (p && p.organizationId === a.orgId) projects.set(p.id, { id: p.id, projectNumber: p.projectNumber, name: p.name });
    }
    const items = pageRows.map((m) => {
      const f = facts.get(m.id)!;
      const role = m.crewRoleId ? roleMap.get(m.crewRoleId) : undefined;
      const shown = redact(m) as Doc<"crewMembers">;
      // Only the list's own columns: never the whole member row (DOB, address, emergency contact, ABN, feed token).
      return {
        id: m.id, firstName: m.firstName, lastName: m.lastName, email: m.email ?? null, phone: m.phone ?? null, type: m.type ?? null,
        status: m.status ?? null, department: m.department ?? null, tags: m.tags ?? [],
        // The rate is the one pay field, and only when the redactor left it (absent, never zero, without crew pay).
        ...(shown.defaultDayRate !== undefined ? { defaultDayRate: shown.defaultDayRate } : {}),
        crewRole: role ? { id: role.id, name: role.name, color: role.color ?? null } : null,
        listStatus: f.status,
        next: f.next ? { startDay: f.next.startDay, status: f.next.status, callId: f.next.callId, project: projects.get(f.next.projectId) ?? null } : null,
        daysThisWeek: f.daysThisWeek,
        clashDay: f.clashDay,
      };
    });
    return { items, total, totalPages, page, pageSize, truncated, today, payVisible: pay };
  },
});

export const crewSegmentCounts = query({
  args: { orgId: v.string(), now: v.optional(v.number()) },
  handler: async (ctx, { orgId, now }) => {
    await requireOrgReadFor(ctx, orgId, "crew");
    const { members, facts, truncated } = await loadCrew(ctx, orgId, now);
    const counts: Record<CrewSegmentKey | "truncated", number> = { all: 0, available: 0, onjob: 0, unconfirmed: 0, inactive: 0, truncated: truncated ? 1 : 0 };
    for (const m of members) for (const k of CREW_SEGMENT_KEYS) if (inCrewSegment(facts.get(m.id)!, k)) counts[k]++;
    return counts;
  },
});

// ─── Clients ─────────────────────────────────────────────────────────────

async function loadClients(ctx: QueryCtx, orgId: string, nowArg: number | undefined) {
  const now = resolveNow(nowArg);
  const today = dayNumber(now);
  const showMoney = await canSeeJobCost(ctx, orgId);
  const [clients, projects, invoices] = await Promise.all([
    collectCapped(ctx.db.query("clients").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)), ROSTER_CAP),
    loadOrgProjects(ctx, orgId),
    collectCapped(ctx.db.query("invoices").withIndex("by_organizationId_status", (q) => q.eq("organizationId", orgId).eq("status", "ISSUED")), ROSTER_CAP),
  ]);
  const projectsBy = new Map<string, typeof projects>();
  for (const p of projects) if (p.clientId) (projectsBy.get(p.clientId) ?? projectsBy.set(p.clientId, []).get(p.clientId)!).push(p);
  const invoicesBy = new Map<string, typeof invoices.rows>();
  for (const i of invoices.rows) (invoicesBy.get(i.clientId) ?? invoicesBy.set(i.clientId, []).get(i.clientId)!).push(i);
  const facts = new Map<string, ClientFacts>();
  for (const c of clients.rows) facts.set(c.id, clientFacts(projectsBy.get(c.id) ?? [], invoicesBy.get(c.id) ?? [], now, showMoney));
  return { clients: clients.rows, facts, today, showMoney, truncated: clients.truncated || invoices.truncated };
}

const CLIENT_SORTS = new Set(["name", "openJobs", "outstanding", "lastJob", "type", "lifetime", "quoted"]);

type ClientSortFn = (c: Doc<"clients">, f: ClientFacts) => unknown;
const clientByName: ClientSortFn = (c) => c.name.toLowerCase();
// A money field the caller can't see is ABSENT on the facts, so it sorts as blank: its order can't leak it.
const CLIENT_SORT_VALUE: Record<string, ClientSortFn> = {
  openJobs: (_c, f) => f.openJobCount,
  lastJob: (_c, f) => f.lastJobAt,
  type: (c) => c.type ?? "",
  outstanding: (_c, f) => f.outstanding ?? null,
  lifetime: (_c, f) => f.lifetime ?? null,
  quoted: (_c, f) => f.quoted ?? null,
  name: clientByName,
};
const clientSortValue = (c: Doc<"clients">, f: ClientFacts, key: string): unknown => (CLIENT_SORT_VALUE[key] ?? clientByName)(c, f);

/** Sums for the head sub line; the money lines exist only when the facts carry money. */
function clientTotals(clients: Doc<"clients">[], facts: Map<string, ClientFacts>) {
  const t = { withOpenJobs: 0, quoted: 0, outstanding: 0 };
  for (const c of clients) {
    const f = facts.get(c.id)!;
    if ((c.isActive ?? true) === true && f.openJobCount > 0) t.withOpenJobs++;
    t.quoted += f.quoted ?? 0;
    t.outstanding += f.outstanding ?? 0;
  }
  return t;
}

export const clientPage = query({
  args: {
    orgId: v.string(),
    now: v.optional(v.number()),
    segment: v.optional(v.string()),
    search: v.optional(v.string()),
    typeIn: strs,
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
    sortBy: v.optional(v.string()),
    sortOrder,
  },
  handler: async (ctx, a) => {
    await requireOrgReadFor(ctx, a.orgId, "client");
    const { page, pageSize } = pageArgs(a);
    const { clients, facts, showMoney, truncated, today } = await loadClients(ctx, a.orgId, a.now);
    // `overdue` needs invoice figures: without them the segment is not offered, so it reads as `all`.
    const asked = (CLIENT_SEGMENT_KEYS as readonly string[]).includes(a.segment ?? "") ? (a.segment as ClientSegmentKey) : "all";
    const seg: ClientSegmentKey = asked === "overdue" && !showMoney ? "all" : asked;
    const sortBy = CLIENT_SORTS.has(a.sortBy ?? "") ? (a.sortBy as string) : "openJobs";
    const filtered = clients.filter((c) => {
      const f = facts.get(c.id)!;
      if (!inClientSegment(f, (c.isActive ?? true) === true, seg)) return false;
      if (!pickIn(a.typeIn, c.type)) return false;
      return !a.search || matchesSearch([c.name, c.contactName, c.contactEmail, ...(c.tags ?? [])], a.search);
    });
    const d = a.sortBy ? dir(a.sortOrder) : -1;
    const sorted = [...filtered].sort(
      (x, y) => compareValues(clientSortValue(x, facts.get(x.id)!, sortBy), clientSortValue(y, facts.get(y.id)!, sortBy), d) || compareValues(x.name.toLowerCase(), y.name.toLowerCase(), 1),
    );
    const { items: pageRows, total, totalPages } = paginateItems(sorted, page, pageSize);
    const items = pageRows.map((c) => {
      const { hasOverdue, ...f } = facts.get(c.id)!;
      void hasOverdue;
      return {
        id: c.id, name: c.name, type: c.type ?? null, contactName: c.contactName ?? null, contactEmail: c.contactEmail ?? null,
        tags: c.tags ?? [], isActive: (c.isActive ?? true) === true, xeroContactId: c.xeroContactId ?? null, xeroLinked: !!c.xeroContactId,
        ...f,
      };
    });
    return { items, total, totalPages, page, pageSize, truncated, today, moneyVisible: showMoney };
  },
});

export const clientSegmentCounts = query({
  args: { orgId: v.string(), now: v.optional(v.number()) },
  handler: async (ctx, { orgId, now }) => {
    await requireOrgReadFor(ctx, orgId, "client");
    const { clients, facts, showMoney, truncated } = await loadClients(ctx, orgId, now);
    const counts: Record<ClientSegmentKey | "truncated", number> = { all: 0, active: 0, quoting: 0, overdue: 0, archived: 0, truncated: truncated ? 1 : 0 };
    for (const c of clients) {
      for (const k of CLIENT_SEGMENT_KEYS) if (inClientSegment(facts.get(c.id)!, (c.isActive ?? true) === true, k)) counts[k]++;
    }
    const { withOpenJobs, quoted, outstanding } = clientTotals(clients, facts);
    // The money lines of the head sub line: absent (not zero) without the invoice line.
    return { ...counts, overdue: showMoney ? counts.overdue : null, withOpenJobs, ...(showMoney ? { quoted, outstanding } : {}) };
  },
});

// ─── Suppliers ───────────────────────────────────────────────────────────

const OPEN_ORDER = new Set(["DRAFT", "ORDERED", "PARTIAL"]);
const COMMITTED = new Set(["ORDERED", "PARTIAL", "RECEIVED"]);
const SUPPLIER_SEGMENTS = ["all", "open", "overdue", "archived"] as const;
type SupplierSegment = (typeof SUPPLIER_SEGMENTS)[number];

type SupplierFacts = { openOrders: number; spendYtd?: number; onHireOrders: number; onHireUnits: number; dueBackDay: number | null; lateDays: number };

/** One order's contribution; spend is committed orders ordered this calendar year, and exists only with money. */
function addOrder(f: SupplierFacts, o: Doc<"supplierOrders">, yearStart: number, showMoney: boolean, today: number) {
  const status = o.status ?? "DRAFT";
  if (isOnHire(o)) addHire(f, o, today);
  if (OPEN_ORDER.has(status)) f.openOrders++;
  if (showMoney && spendsThisYear(o, status, yearStart)) f.spendYtd = (f.spendYtd ?? 0) + Number(o.total ?? 0);
}

/** The ONE date an order's spend is keyed on (spend and the partial test both read it). */
const orderSpendKey = (o: Doc<"supplierOrders">) => o.orderDate ?? o.createdAt ?? 0;

const spendsThisYear = (o: Doc<"supplierOrders">, status: string, yearStart: number) => COMMITTED.has(status) && orderSpendKey(o) >= yearStart;

/** An order still on hire: counts, its due day (the earliest wins) and how late the most overdue one is. */
function addHire(f: SupplierFacts, o: Doc<"supplierOrders">, today: number) {
  f.onHireOrders++;
  if (o.returnDueDate != null) {
    const due = dayNumber(o.returnDueDate);
    f.dueBackDay = f.dueBackDay == null ? due : Math.min(f.dueBackDay, due);
    f.lateDays = Math.max(f.lateDays, returnLateDays(o, today));
  }
}

function supplierFacts(suppliers: Doc<"suppliers">[], orders: Doc<"supplierOrders">[], yearStart: number, showMoney: boolean, today: number) {
  const facts = new Map<string, SupplierFacts>();
  for (const s of suppliers) facts.set(s.id, { openOrders: 0, onHireOrders: 0, onHireUnits: 0, dueBackDay: null, lateDays: 0, ...(showMoney ? { spendYtd: 0 } : {}) });
  for (const o of orders) {
    const f = facts.get(o.supplierId);
    if (f) addOrder(f, o, yearStart, showMoney, today);
  }
  return facts;
}

/** Units on hire per supplier: the line quantities of the orders still on hire only (bounded by those orders). */
async function addHireUnits(ctx: QueryCtx, orgId: string, orders: Doc<"supplierOrders">[], facts: Map<string, SupplierFacts>) {
  for (const o of orders.filter(isOnHire)) {
    const f = facts.get(o.supplierId);
    if (!f || o.organizationId !== orgId) continue;
    const items = await collectCapped(ctx.db.query("supplierOrderItems").withIndex("by_orderId", (q) => q.eq("orderId", o.id)), 500);
    f.onHireUnits += items.rows.reduce((n, i) => n + (i.quantity ?? 0), 0);
  }
}

async function loadSuppliers(ctx: QueryCtx, orgId: string, nowArg: number | undefined) {
  const nowMs = resolveNow(nowArg);
  const today = dayNumber(nowMs);
  const yearStart = Date.UTC(new Date(nowMs).getUTCFullYear(), 0, 1);
  const showMoney = await canSeeJobCost(ctx, orgId);
  const [suppliers, orders] = await Promise.all([
    collectCapped(ctx.db.query("suppliers").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)), ROSTER_CAP),
    // NEWEST first: when the cap bites it drops the oldest orders, never the newest (the ones that
    // are open, on hire or in this year's spend).
    collectCapped(ctx.db.query("supplierOrders").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).order("desc"), ROSTER_CAP),
  ]);
  const facts = supplierFacts(suppliers.rows, orders.rows, yearStart, showMoney, today);
  await addHireUnits(ctx, orgId, orders.rows, facts);
  // Spend this year is a floor only when the read stopped while every order it read is still inside the
  // year (by the SAME key the spend uses); if it reached an order dated before the year, the year is fully
  // covered and only older history was dropped.
  const spendPartial = orders.truncated && orders.rows.every((o) => orderSpendKey(o) >= yearStart);
  return { suppliers: suppliers.rows, facts, showMoney, truncated: suppliers.truncated || orders.truncated, spendPartial };
}

type SupplierSortFn = (s: Doc<"suppliers">, f: SupplierFacts) => unknown;
const supplierByName: SupplierSortFn = (s) => s.name.toLowerCase();
const SUPPLIER_SORT_VALUE: Record<string, SupplierSortFn> = {
  openOrders: (_s, f) => f.openOrders,
  onHire: (_s, f) => f.onHireUnits,
  dueBack: (_s, f) => f.dueBackDay ?? Number.POSITIVE_INFINITY,
  spend: (_s, f) => f.spendYtd ?? null, // absent without money, so its order can't leak it
  phone: (s) => s.phone ?? "",
  email: (s) => s.email ?? "",
  accountNumber: (s) => s.accountNumber ?? "",
  name: supplierByName,
};
const supplierSortValue = (s: Doc<"suppliers">, f: SupplierFacts, key: string): unknown => (SUPPLIER_SORT_VALUE[key] ?? supplierByName)(s, f);

const inSupplierSegment = (active: boolean, f: SupplierFacts, seg: SupplierSegment) => {
  if (seg === "archived") return !active;
  if (seg === "open") return active && f.openOrders > 0;
  if (seg === "overdue") return active && f.lateDays > 0;
  return active;
};

const SUPPLIER_SORTS = new Set(["name", "openOrders", "onHire", "dueBack", "spend", "phone", "accountNumber", "email"]);

export const supplierPage = query({
  args: {
    orgId: v.string(),
    now: v.optional(v.number()),
    segment: v.optional(v.string()),
    search: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
    sortBy: v.optional(v.string()),
    sortOrder,
  },
  handler: async (ctx, a) => {
    await requireOrgReadFor(ctx, a.orgId, "supplier");
    const { page, pageSize } = pageArgs(a);
    const { suppliers, facts, showMoney, truncated, spendPartial } = await loadSuppliers(ctx, a.orgId, a.now);
    const seg = (SUPPLIER_SEGMENTS as readonly string[]).includes(a.segment ?? "") ? (a.segment as SupplierSegment) : "all";
    const sortBy = SUPPLIER_SORTS.has(a.sortBy ?? "") ? (a.sortBy as string) : "name";
    const matches = (s: Doc<"suppliers">) => !a.search || matchesSearch([s.name, s.contactName, s.email, s.accountNumber, ...(s.tags ?? [])], a.search);
    const filtered = suppliers.filter((s) => inSupplierSegment((s.isActive ?? true) === true, facts.get(s.id)!, seg) && matches(s));
    const sorted = [...filtered].sort(
      (x, y) => compareValues(supplierSortValue(x, facts.get(x.id)!, sortBy), supplierSortValue(y, facts.get(y.id)!, sortBy), dir(a.sortOrder)) || compareValues(x.name.toLowerCase(), y.name.toLowerCase(), 1),
    );
    const { items: pageRows, total, totalPages } = paginateItems(sorted, page, pageSize);
    const items = pageRows.map((s) => ({
      id: s.id, name: s.name, contactName: s.contactName ?? null, email: s.email ?? null, phone: s.phone ?? null,
      accountNumber: s.accountNumber ?? null, tags: s.tags ?? [], isActive: (s.isActive ?? true) === true, ...facts.get(s.id)!,
    }));
    return { items, total, totalPages, page, pageSize, truncated, spendPartial, moneyVisible: showMoney };
  },
});

export const supplierSegmentCounts = query({
  args: { orgId: v.string(), now: v.optional(v.number()) },
  handler: async (ctx, { orgId, now }) => {
    await requireOrgReadFor(ctx, orgId, "supplier");
    const { suppliers, facts, showMoney, truncated, spendPartial } = await loadSuppliers(ctx, orgId, now);
    const counts = { all: 0, open: 0, overdue: 0, archived: 0, truncated: truncated ? 1 : 0, spendPartial: spendPartial ? 1 : 0, openOrders: 0 };
    let spend = 0;
    for (const s of suppliers) {
      const active = (s.isActive ?? true) === true;
      const f = facts.get(s.id)!;
      for (const k of SUPPLIER_SEGMENTS) if (inSupplierSegment(active, f, k)) counts[k]++;
      counts.openOrders += active ? f.openOrders : 0;
      spend += f.spendYtd ?? 0;
    }
    return { ...counts, ...(showMoney ? { spendYtd: spend } : {}) };
  },
});
