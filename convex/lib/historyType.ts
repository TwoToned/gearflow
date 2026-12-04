/**
 * The type word of a People record's History row (BK-P): `Jobs · Money · Calls · Time · Orders · Status · Files`.
 * DERIVED on read from the audit row's own entity / action / details, never stored: there is no type column and
 * nothing may add one (a second copy of "what kind of event is this" would disagree with the row the moment the
 * writer changed). Notes are not audit rows (they are comment threads) and are typed on the client.
 */
export type HistoryRecordKind = "client" | "crew" | "supplier" | "order";
export type HistoryType = "job" | "money" | "call" | "time" | "order" | "status" | "file" | "change";

export interface HistoryRow {
  entityType: string;
  action?: string;
  details?: unknown;
}

/** The words each record kind filters by (after `All`, before `Notes · Changes`), in display order. */
export const HISTORY_TYPES: Record<HistoryRecordKind, readonly Exclude<HistoryType, "change">[]> = {
  client: ["job", "money"],
  crew: ["call", "time"],
  supplier: ["order"],
  order: ["status", "file"],
};

const FILE_TABLES = new Set(["supplierOrderFiles", "supplierDocuments"]);

export function historyType(kind: HistoryRecordKind, row: HistoryRow): HistoryType {
  switch (kind) {
    case "client":
      if (row.entityType === "project") return "job";
      if (row.entityType === "invoice" || row.entityType === "payment") return "money";
      return "change";
    case "crew":
      if (row.entityType === "crew_assignment") return "call";
      if (row.entityType === "crew_time_entry") return "time";
      return "change";
    case "supplier":
      return row.entityType === "supplierOrder" ? "order" : "change";
    case "order": {
      const d = row.details as { rowOp?: { table?: string }; fieldEdit?: { after?: Record<string, unknown> } } | undefined;
      if (d?.rowOp?.table && FILE_TABLES.has(d.rowOp.table)) return "file";
      if (d?.fieldEdit?.after && "status" in d.fieldEdit.after) return "status";
      return "change";
    }
  }
}
