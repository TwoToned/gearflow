"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useLineItemWrites } from "@/hooks/use-line-item-writes";
import { useCanDo } from "@/lib/use-permissions";
import { announceListWrite } from "@/lib/list-write-toast";
import { showError } from "@/lib/show-error";
import { scanHref } from "@/lib/scan-page";
import { buildRowFacts, type RowFacts, type SkippedAccessory } from "@/lib/warehouse-row-facts-view";
import type { LineItem } from "@/components/warehouse/warehouse-types";
import { api } from "../../../../convex/_generated/api";
import { AssetHistorySheet, type HistoryTarget } from "./asset-history-sheet";
import { SkipAccessoryDialog, type SkipAccessoryTarget } from "./skip-accessory-dialog";

/** The verbs a row / unit / skipped-accessory ⋯ can offer beyond the stage's own; each is ABSENT when the caller may not. */
export interface RowVerbs {
  /** `Skip for this job…` on a catalog accessory (needs `project:manage_line_items`, the write's own gate). */
  skip?: (parent: LineItem, accessory: LineItem) => void;
  /** `Pack anyway` on a skipped row. */
  packAnyway?: (parent: LineItem, skipped: SkippedAccessory) => void;
  /** `Where it has been` for one serialised asset. */
  history?: (assetId: string, tag: string) => void;
  /** `Run the check only`: the Scan page's Check mode on that tag (no prep write). Needs `warehouse:scan`. */
  checkOnly?: (tag: string) => void;
}

/**
 * The warehouse job page's derived row facts (ONE bounded `warehouseDetail.rowFacts` subscription), the verbs built
 * over existing writes / reads, and the overlays those verbs open. The page renders `overlays` once.
 */
export interface RowExtras { facts: RowFacts; verbs: RowVerbs; formatDay: (ms: number) => string }

export function useRowVerbs(orgId: string | undefined, projectId: string, formatDay: (ms: number) => string): { extras: RowExtras; overlays: ReactNode } {
  const router = useRouter();
  const data = useAuthedQuery(api.warehouseDetail.rowFacts, orgId ? { projectId, orgId } : "skip");
  const facts = useMemo(() => buildRowFacts(data), [data]);
  const canPlan = useCanDo("project", "manage_line_items");
  const canScan = useCanDo("warehouse", "scan");
  const writes = useLineItemWrites();
  const [skipTarget, setSkipTarget] = useState<SkipAccessoryTarget | null>(null);
  const [history, setHistory] = useState<HistoryTarget | null>(null);
  const [pending, setPending] = useState(false);

  /** ONE write + ONE toast whose Undo is the exact `undoSetAccessoryExcluded` (ids only). */
  const run = async (a: { lineId: string; accessoryId: string; exclude: boolean; reason?: string }, done: string, undone: string) => {
    setPending(true);
    try {
      const res = await writes.setAccessoryExcluded(a);
      if (res.changed) announceListWrite({ title: done, undoneTitle: undone, performUndo: async () => { await writes.undoSetAccessoryExcluded(a.lineId, res.auditId); } });
    } catch (e) {
      showError(e, { fallbackTitle: a.exclude ? "Couldn't skip it" : "Couldn't pack it" });
    } finally {
      setPending(false);
      setSkipTarget(null);
    }
  };

  const verbs: RowVerbs = {
    skip: canPlan ? (parent, acc) => {
      if (!acc.bulkAssetId) return;
      setSkipTarget({ lineId: parent.id, accessoryId: acc.bulkAssetId, name: acc.model?.name ?? acc.description ?? "Accessory", parentName: parent.model?.name ?? parent.description ?? "this line" });
    } : undefined,
    packAnyway: canPlan ? (parent, s) => void run({ lineId: parent.id, accessoryId: s.accessoryId, exclude: false }, `Packing ${s.name} after all`, "Skipped again") : undefined,
    history: (assetId, tag) => setHistory({ assetId, tag }),
    checkOnly: canScan ? (tag) => router.push(scanHref({ mode: "check", tag })) : undefined,
  };

  const overlays = (
    <>
      <SkipAccessoryDialog
        target={skipTarget} pending={pending} onCancel={() => setSkipTarget(null)}
        onConfirm={(reason) => skipTarget && void run({ lineId: skipTarget.lineId, accessoryId: skipTarget.accessoryId, exclude: true, reason }, `Skipped ${skipTarget.name} for this job`, "Skip undone")}
      />
      <AssetHistorySheet orgId={orgId} target={history} onClose={() => setHistory(null)} />
    </>
  );
  return { extras: { facts, verbs, formatDay }, overlays };
}
