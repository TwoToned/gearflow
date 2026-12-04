"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { SubHireShortfallDialog } from "@/components/overbookings/sub-hire-shortfall-dialog";
import { useRangeSelection } from "@/components/crew/workspace/planner/use-range-selection";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { buildScheduleGearBulkActions, buildScheduleGearRowActions } from "@/lib/row-actions/schedule-gear";
import type { GearData, GearRow } from "@/lib/schedule-gear";
import { peakShort, type PeakShort } from "@/lib/schedule-gear-short";
import { useCanDo } from "@/lib/use-permissions";
import { SubHireShortDialog } from "./sub-hire-short-dialog";

/** The ticked models (always-on checkboxes, shift-click for a range): what the Gear bulk bar acts on. */
export interface GearSelection {
  ids: ReadonlySet<string>;
  onToggle: (id: string, shift: boolean) => void;
  onToggleAll: (on: boolean) => void;
}

/**
 * The Gear view's selection, row ⋯ and bulk `Sub-hire n short`. No write path of
 * its own: both open the sub-hire shortfall dialogs, and the cover is written on a
 * job's Equipment tab by the existing `coverShortfallNative`. Ticks count only
 * while their model is still shown.
 */
export function useGearBulk(data: GearData | undefined, shown: GearRow[]) {
  const router = useRouter();
  const canSubHire = useCanDo("subHire", "create");
  const canModel = useCanDo("model", "read");
  const sel = useRangeSelection();
  const [single, setSingle] = React.useState<PeakShort | null>(null);
  const [many, setMany] = React.useState<PeakShort[] | null>(null);
  const order = shown.map((r) => r.modelId);
  const ticked = shown.filter((r) => sel.ids.has(r.modelId));
  const peakOf = (r: GearRow): PeakShort | null => (data ? peakShort(r, data) : null);
  const tickedShort = ticked.flatMap((r) => peakOf(r) ?? []);

  const selection: GearSelection = {
    ids: sel.ids,
    onToggle: (id, shift) => sel.toggle(id, order, shift),
    onToggleAll: (on) => sel.setAll(order, on),
  };
  const menuFor = (r: GearRow): ActionMenuSpec => {
    const peak = peakOf(r);
    return buildScheduleGearRowActions({
      shortQty: peak?.qty ?? 0,
      canSubHire,
      canModel,
      openModel: () => router.push(`/assets/models/${r.modelId}`),
      openOverbookings: () => router.push("/overbookings"),
      openSubHire: () => setSingle(peak),
    });
  };
  const actions = buildScheduleGearBulkActions(tickedShort.length, canSubHire, () => setMany(tickedShort));
  const dialogs = (
    <>
      <SubHireShortfallDialog
        open={!!single}
        onOpenChange={(o) => !o && setSingle(null)}
        modelName={single?.name ?? ""}
        shortfallQty={single?.qty ?? 0}
        projects={(single?.jobs ?? []).map((j) => ({ id: j.id, name: j.name, projectNumber: j.projectNumber }))}
        shortBy={Object.fromEntries((single?.jobs ?? []).map((j) => [j.id, j.qty]))}
      />
      <SubHireShortDialog models={many} onClose={() => setMany(null)} />
    </>
  );
  return { selection, menuFor, actions, ticked, clear: sel.clear, dialogs };
}
