/**
 * Pure derivations behind `warehouseDetail.rowFacts` (warehouse job page, spec 9.2): the per-unit check result,
 * the shelf a line sits on and the PO a short line waits on. Nothing here is stored; every figure is computed
 * from rows other writes already own.
 */

export interface CheckRecordLite {
  lineItemId?: string;
  assetId?: string;
  bulkAssetId?: string;
  context: string;
  result: "PASS" | "FAIL" | "NOTES_ONLY";
  checkItemLabelSnapshot: string;
  performedAt?: number;
}

export interface UnitCheckSummary {
  lineItemId: string;
  /** The unit's asset (or bulk asset) the run was for; null for a line-level run. */
  unitKey: string | null;
  context: string;
  failed: number;
  passed: number;
  /** Labels of the checks that failed in the latest run. */
  failedLabels: string[];
  at: number;
}

/**
 * The LATEST run per (line, unit): records saved by one submit share `performedAt`, so the newest timestamp's
 * records ARE the run. A unit never checked has no summary (the page prints `…`, never a pass).
 */
export function summariseUnitChecks(records: readonly CheckRecordLite[]): UnitCheckSummary[] {
  const latest = new Map<string, { at: number; rows: CheckRecordLite[] }>();
  for (const r of records) {
    if (!r.lineItemId) continue;
    const key = `${r.lineItemId}\u0000${r.assetId ?? r.bulkAssetId ?? ""}`;
    const at = r.performedAt ?? 0;
    const cur = latest.get(key);
    if (!cur || at > cur.at) latest.set(key, { at, rows: [r] });
    else if (at === cur.at) cur.rows.push(r);
  }
  return [...latest.entries()].map(([key, { at, rows }]) => {
    const [lineItemId, unitKey] = key.split("\u0000") as [string, string];
    const failed = rows.filter((r) => r.result === "FAIL");
    return {
      lineItemId, unitKey: unitKey || null, context: rows[0]!.context, at,
      failed: failed.length, passed: rows.filter((r) => r.result === "PASS").length,
      failedLabels: failed.map((r) => r.checkItemLabelSnapshot),
    };
  });
}

export interface PoFact { modelId: string; number: string; dueAt?: number }

/** The soonest-due open order per model: `PO-118 due Mon`. A sub-hire with no linked PO shows its own number. */
export function poFactsFor(
  orders: ReadonlyArray<{ number: string; dueAt?: number; status?: string; modelIds: readonly string[] }>,
): PoFact[] {
  const byModel = new Map<string, PoFact>();
  for (const o of orders) {
    if (o.status === "CANCELLED" || o.status === "RETURNED") continue;
    for (const modelId of o.modelIds) {
      const cur = byModel.get(modelId);
      const better = !cur || (o.dueAt != null && (cur.dueAt == null || o.dueAt < cur.dueAt));
      if (better) byModel.set(modelId, { modelId, number: o.number, dueAt: o.dueAt });
    }
  }
  return [...byModel.values()];
}
