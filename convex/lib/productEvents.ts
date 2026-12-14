/**
 * Audit row → PostHog product event (the Convex half of the PostHog data
 * foundation, `convex/posthogExport.ts`). Pure, so it is unit tested and the
 * export action stays a thin transport.
 *
 * The audit log (`activityLogs`) is already the ONE record every write makes —
 * browser, API, MCP, Mira and crons alike, inside the write's own transaction —
 * so exporting it gives server-truth events without touching ~270 write paths.
 * Every row becomes exactly one event: a NAMED product event when its
 * (entityType, action) is in {@link RULES} (job lifecycle, money, warehouse),
 * otherwise the generic `flow_audit`. A new product event is one row here.
 *
 * Identity matches the browser: `distinct_id` is the acting user's Better Auth
 * id (posthog-identify.tsx), the org is the `organization` group. Owner-approved
 * full capture (docs/exceptions.md, R-8.12.4): the entity name and summary go too.
 */
export type ExportableAuditRow = {
  id: string;
  organizationId: string;
  action: string;
  entityType: string;
  entityId: string;
  entityName: string;
  userId?: string;
  summary: string;
  details?: unknown;
  metadata?: unknown;
  projectId?: string;
  assetId?: string;
  kitId?: string;
  createdAt?: number;
  _creationTime: number;
};

export type PostHogBatchEvent = {
  event: string;
  distinct_id: string;
  timestamp: string;
  properties: Record<string, string | number | boolean | Record<string, string>>;
};

type Rule = { entityType?: string; action: string; event: string };

/** Named product events. `entityType` absent = the action alone identifies it. */
export const RULES: readonly Rule[] = [
  // Job lifecycle
  { entityType: "project", action: "CREATE", event: "job_created" },
  { entityType: "project", action: "STATUS_CHANGE", event: "job_status_changed" },
  { action: "PROJECT_VERSION_CREATED", event: "job_version_created" },
  { action: "PROJECT_VERSION_MADE_LIVE", event: "job_version_made_live" },
  // Money
  { action: "QUOTE_CREATED", event: "quote_created" },
  { action: "QUOTE_SENT", event: "quote_sent" },
  { action: "QUOTE_ACCEPTED", event: "quote_accepted" },
  { action: "QUOTE_DECLINED", event: "quote_declined" },
  { action: "QUOTE_RECALLED", event: "quote_recalled" },
  { action: "INVOICE_CREATED", event: "invoice_created" },
  { action: "INVOICE_ISSUED", event: "invoice_issued" },
  { action: "INVOICE_VOIDED", event: "invoice_voided" },
  { action: "INVOICE_CREDIT_CREATED", event: "invoice_credit_created" },
  { entityType: "payment", action: "CREATE", event: "payment_recorded" },
  { entityType: "payment", action: "UPDATE", event: "payment_voided" },
  // Warehouse
  { action: "CHECK_OUT", event: "gear_deployed" },
  { action: "CHECK_IN", event: "gear_returned" },
  { action: "FORCE_RETURN", event: "gear_force_returned" },
  { action: "SCAN_VERIFY", event: "gear_scan_verified" },
  // Any exact Undo
  { action: "UNDO", event: "write_undone" },
];

export const GENERIC_EVENT = "flow_audit";

export function productEventName(entityType: string, action: string): string {
  const rule =
    RULES.find((r) => r.entityType === entityType && r.action === action) ??
    RULES.find((r) => r.entityType === undefined && r.action === action);
  return rule?.event ?? GENERIC_EVENT;
}

/** The first `{ field: "status", from, to }` change in a row's details, if any. */
function statusChange(details: unknown): { from?: string; to?: string } {
  const changes = (details as { changes?: unknown } | null | undefined)?.changes;
  if (!Array.isArray(changes)) return {};
  const c = changes.find((x) => (x as { field?: unknown })?.field === "status") as
    | { from?: unknown; to?: unknown }
    | undefined;
  if (!c) return {};
  return {
    ...(typeof c.from === "string" ? { from: c.from } : {}),
    ...(typeof c.to === "string" ? { to: c.to } : {}),
  };
}

function actorKind(metadata: unknown): "agent" | "user" {
  return (metadata as { actorType?: unknown } | null | undefined)?.actorType === "apiKey" ? "agent" : "user";
}

export function toPostHogEvent(row: ExportableAuditRow): PostHogBatchEvent {
  const event = productEventName(row.entityType, row.action);
  const status = event === "job_status_changed" ? statusChange(row.details) : {};
  const properties: PostHogBatchEvent["properties"] = {
    $groups: { organization: row.organizationId },
    source: "audit_log",
    audit_id: row.id,
    entity_type: row.entityType,
    entity_id: row.entityId,
    entity_name: row.entityName,
    action: row.action,
    actor: actorKind(row.metadata),
    summary: row.summary.slice(0, 500),
    ...(row.projectId ? { project_id: row.projectId } : {}),
    ...(row.assetId ? { asset_id: row.assetId } : {}),
    ...(row.kitId ? { kit_id: row.kitId } : {}),
    ...(status.from ? { from_status: status.from } : {}),
    ...(status.to ? { to_status: status.to } : {}),
  };
  return {
    event,
    distinct_id: row.userId || "server",
    timestamp: new Date(row.createdAt ?? row._creationTime).toISOString(),
    properties,
  };
}
