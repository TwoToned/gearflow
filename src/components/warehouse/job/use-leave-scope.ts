"use client";

import { useLineItemWrites } from "@/hooks/use-line-item-writes";
import { announceListWrite, listWriteTitle } from "@/lib/list-write-toast";
import { useCanDo } from "@/lib/use-permissions";
import { sameModelLeaveTargets } from "@/lib/warehouse-leave-scope";
import { modelDisplayName, type LineItem } from "@/components/warehouse/warehouse-types";
import type { GateDecision } from "./deploy-gate-dialog";
import type { MissingAccessory } from "./job-types";

type Written = { lineId: string; auditId: string };
type Skipped = { name: string; why: string };

/**
 * The deploy gate's `Every <model> on this job` (decision Q8): the same accessory is left behind, with the same
 * reason, on every other line of the model still to pick it. Each line goes through the existing
 * `setAccessoryExcludedNative` (its own audit row); the batch has ONE Undo that reverses exactly those writes. Absent
 * without `project:manage_line_items`, the write's own gate.
 */
export function useLeaveScope(lineItems: LineItem[]) {
  const canPlan = useCanDo("project", "manage_line_items");
  const writes = useLineItemWrites();

  /** `{ name, count }` for the gate row's scope chip, or undefined when it means nothing. */
  const sameModel = (m: MissingAccessory, gateParentIds: ReadonlySet<string>) => {
    if (!canPlan) return undefined;
    const count = sameModelLeaveTargets(lineItems, m.parentLineItemId, m.accessoryLineItemId, gateParentIds).length;
    const parent = lineItems.find((l) => l.id === m.parentLineItemId);
    return count > 0 && parent ? { name: modelDisplayName(parent), count } : undefined;
  };

  /** One line's skip; a refusal is named in the toast, never silent. */
  const skipOne = async (t: { lineId: string; accessoryId: string }, reason: string, done: Written[], skipped: Skipped[]) => {
    try {
      const res = await writes.setAccessoryExcluded({ lineId: t.lineId, accessoryId: t.accessoryId, exclude: true, reason });
      if (res.changed) done.push({ lineId: t.lineId, auditId: res.auditId });
    } catch (e) {
      const li = lineItems.find((l) => l.id === t.lineId);
      skipped.push({ name: li ? modelDisplayName(li) : "a line", why: e instanceof Error ? e.message : "could not skip it" });
    }
  };

  /** After the gate settled: write the wider reasons, then ONE toast whose Undo reverses exactly those writes. */
  const apply = async (decisions: GateDecision[], rows: MissingAccessory[], gateParentIds: ReadonlySet<string>) => {
    if (!canPlan) return;
    const byId = new Map(rows.map((r) => [r.accessoryLineItemId, r]));
    const wide = decisions.filter((d) => d.scope === "model" && d.action === "leave" && d.reason.trim() && byId.get(d.id)?.tier === "DEFAULT");
    const done: Written[] = [];
    const skipped: Skipped[] = [];
    for (const d of wide) {
      for (const t of sameModelLeaveTargets(lineItems, byId.get(d.id)!.parentLineItemId, d.id, gateParentIds)) await skipOne(t, d.reason.trim(), done, skipped);
    }
    if (done.length === 0 && skipped.length === 0) return;
    announceListWrite({
      title: listWriteTitle(`Left behind on ${done.length} more line${done.length === 1 ? "" : "s"}`, skipped),
      undoneTitle: "Packing them again",
      performUndo: done.length > 0 ? async () => { for (const w of done) await writes.undoSetAccessoryExcluded(w.lineId, w.auditId); } : undefined,
    });
  };

  return { sameModel, apply };
}
export type LeaveScopeWrites = ReturnType<typeof useLeaveScope>;
