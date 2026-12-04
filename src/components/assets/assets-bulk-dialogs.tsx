"use client";

import * as React from "react";

import { ScheduleServiceDialog } from "@/components/assets/detail/asset-dialogs";
import { ModelPrintLabelsDialog } from "@/components/assets/model-print-labels-dialog";
import { useMaintenanceWrites } from "@/hooks/use-maintenance-writes";
import { announceListWrite, plural } from "@/lib/list-write-toast";
import type { AssetSource } from "@/lib/list-views/assets";
import type { ModelLabel } from "@/lib/model-labels";
import { showError } from "@/lib/show-error";

type Seen = React.MutableRefObject<Map<string, AssetSource>>;

/** The label sheet for the selected units: each tag as a QR with its unit name (or model), in tag order. Desktop only (browser print). */
export function BulkLabelsDialog({ ids, seen, onClose }: { ids: string[] | null; seen: Seen; onClose: () => void }) {
  const labels = React.useMemo<ModelLabel[]>(
    () =>
      (ids ?? [])
        .flatMap((id) => seen.current.get(id) ?? [])
        .map((a): ModelLabel => ({ kind: "serialized", tag: a.assetTag, caption: a.customName || a.model?.name || a.assetTag }))
        .sort((a, b) => a.tag.localeCompare(b.tag, undefined, { numeric: true })),
    [ids, seen],
  );
  return <ModelPrintLabelsDialog open={ids !== null} onOpenChange={(o) => !o && onClose()} modelName={ids ? plural(ids.length, "selected unit") : ""} labels={labels} />;
}

/**
 * `Schedule service n`: the unit page's own Schedule service dialog, once for the selection. ONE preventative
 * maintenance job is created linking every selected unit (the existing create), and the toast's Undo is the
 * existing `undoCreate` of that one record, so there is no second write or reverse.
 */
export function BulkServiceDialog({ ids, onClose }: { ids: string[] | null; onClose: () => void }) {
  const maintenance = useMaintenanceWrites();
  const n = ids?.length ?? 0;
  return (
    <ScheduleServiceDialog
      open={ids !== null}
      onOpenChange={(o) => !o && onClose()}
      tag={plural(n, "unit")}
      onSchedule={async ({ title, scheduledDate }) => {
        try {
          const { id: recordId } = await maintenance.create({ assetIds: ids ?? [], type: "PREVENTATIVE", status: "SCHEDULED", title, scheduledDate });
          announceListWrite({ title: `Scheduled ${title} for ${plural(n, "unit")}`, undoneTitle: "Service removed", performUndo: async () => void (await maintenance.undoCreate(recordId)) });
        } catch (e) {
          showError(e, { fallbackTitle: "Couldn't schedule the service" });
        }
      }}
    />
  );
}
