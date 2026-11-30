"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { RescheduleDialog } from "@/components/maintenance/maintenance-bulk-dialogs";
import { CompleteRecordDialog } from "@/components/maintenance/record/complete-record-dialog";
import { BulkBar } from "@/components/ui/bulk-bar";
import { EmptyState } from "@/components/ui/empty-state";
import { LineRowList, visibleRowIds } from "@/components/ui/line-row";
import { useFormatters } from "@/components/providers/format-provider";
import { useMaintenanceWrites } from "@/hooks/use-maintenance-writes";
import { inMaintenanceWord, MAINTENANCE_WORDS, type MaintenanceWord } from "@/lib/asset-record";
import type { NativeAssetDetail } from "@/lib/asset-detail-reconstruct";
import { announceListWrite, plural } from "@/lib/list-write-toast";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { FactColumn, LineRowData } from "@/lib/primitives/types";
import { buildMaintenanceActions, buildMaintenanceBulkActions } from "@/lib/row-actions/maintenance";
import { getStatusIntent } from "@/lib/status-colors";
import { formatLabel, maintenanceStatusLabels, maintenanceTypeLabels } from "@/lib/status-labels";
import { showError } from "@/lib/show-error";
import { useCanDo } from "@/lib/use-permissions";
import { isOpenMaintenance } from "../../../../convex/lib/maintenanceOpen";
import { FilterWords, linkWord } from "./filter-words";

type MRecord = NativeAssetDetail["maintenanceLinks"][number]["maintenanceRecord"];

const COLUMNS: FactColumn[] = [
  { id: "type", header: "Type" },
  { id: "date", header: "Due / done" },
  { id: "result", header: "Result" },
  { id: "status", header: "Status" },
];

interface RowVerbs { open: () => void; markDone?: () => void; reschedule?: () => void }

/** One record as a list row: facts, the dot-word status and the row ⋯. */
function rowOf(m: MRecord, formatDate: (d: Date | string | null) => string, v: RowVerbs): LineRowData {
  const status = m.status ?? "";
  return {
    id: m.id,
    kind: "service",
    title: m.title,
    subtitle: m.incidentType ? "reported issue" : undefined,
    facts: {
      type: { kind: "text", label: maintenanceTypeLabels[m.type] ?? formatLabel(m.type) },
      date: { kind: "text", label: formatDate(m.completedDate || m.scheduledDate) },
      result: { kind: "text", label: m.result ? (m.result === "PASS" ? "Pass" : formatLabel(m.result)) : "—" },
    },
    status: { label: maintenanceStatusLabels[status] ?? formatLabel(status), intent: getStatusIntent("maintenance", status) },
    menu: buildMaintenanceActions({ title: m.title, onOpen: v.open, onMarkDone: v.markDone, onReschedule: v.reschedule }),
    href: `/maintenance/${m.id}`,
    onOpen: v.open,
  };
}

/** Reschedule over the existing `bulkReschedule`, one guarded Undo for the batch (the Maintenance list's own closure shape). */
function useReschedule() {
  const writes = useMaintenanceWrites();
  const [ids, setIds] = React.useState<string[] | null>(null);
  const submit = async (ms: number) => {
    try {
      const r = await writes.bulkReschedule(ids ?? [], ms);
      if (r.count === 0) return void toast("Nothing changed");
      announceListWrite({ title: `Rescheduled ${plural(r.count, "record")}`, undoneTitle: "Change undone", performUndo: async () => void (await writes.undoBulkEdit(r.auditIds)) });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not reschedule" });
      throw e;
    }
  };
  return { ids, setIds, submit };
}

/**
 * Bulk `Mark done n`: a Pass done today for each open job with its default dispositions (`bulkCompleteNative`); jobs
 * that are not open are skipped and named; ONE Undo for the batch, exact and whole (`undoBulkCompleteNative`).
 */
function useBulkMarkDone() {
  const writes = useMaintenanceWrites();
  return async (ids: string[]) => {
    try {
      const r = await writes.bulkComplete(ids, "PASS", Date.now());
      const skippedWhy = r.skipped.length ? ` · ${r.skipped.length} skipped (${[...new Set(r.skipped.map((s) => s.reason.toLowerCase()))].join(", ")})` : "";
      if (r.done.length === 0) return void toast(`Nothing to mark done${skippedWhy}`);
      announceListWrite({
        title: `Marked ${plural(r.done.length, "record")} done${skippedWhy}`,
        undoneTitle: "Change undone",
        performUndo: async () => void (await writes.undoBulkComplete(r.done.map((d) => ({ id: d.id, auditId: d.auditId })))),
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not mark the records done" });
    }
  };
}

/**
 * Maintenance (§9d): `All Open Done` words, `Schedule service…` / `Report issue…`, a row per record with a
 * checkbox, a dot-word status and a row ⋯ (Open · Mark done… · Reschedule…), and a bulk `Mark done n` ·
 * `Reschedule…`. Every verb has an exact Undo; a single Mark done opens its own dialog (result, labour).
 */
export function AssetMaintenanceTab({ asset, onSchedule, onReport }: { asset: NativeAssetDetail; onSchedule?: () => void; onReport?: () => void }) {
  const router = useRouter();
  const { formatDate } = useFormatters();
  const canUpdate = useCanDo("maintenance", "update");
  const [word, setWord] = React.useState<MaintenanceWord>("all");
  const [markingDone, setMarkingDone] = React.useState<string | null>(null);
  const resched = useReschedule();
  const bulkDone = useBulkMarkDone();
  const records: MRecord[] = asset.maintenanceLinks.map((l) => l.maintenanceRecord).filter((m) => inMaintenanceWord(m.status, word));
  const rows = records.map((m) => rowOf(m, formatDate, {
    open: () => router.push(`/maintenance/${m.id}`),
    markDone: canUpdate && isOpenMaintenance(m.status) ? () => setMarkingDone(m.id) : undefined,
    reschedule: canUpdate ? () => resched.setIds([m.id]) : undefined,
  }));
  const selection = useRowSelection(visibleRowIds([{ section: { id: "maintenance", title: "" }, rows, headless: true }]));
  const total = asset.maintenanceLinks.length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <FilterWords value={word} onChange={setWord} items={MAINTENANCE_WORDS} />
        <span className="flex-1" />
        {onSchedule ? <button type="button" className={linkWord} onClick={onSchedule}>Schedule service…</button> : null}
        {onReport ? <button type="button" className={linkWord} onClick={onReport}>Report issue…</button> : null}
      </div>
      {total === 0 ? (
        <EmptyState title="No maintenance records" description="Servicing, repairs and test & tag history for this asset land here." />
      ) : rows.length === 0 ? (
        <p className="py-6 text-table-cell text-muted">No {word} records.</p>
      ) : (
        <LineRowList rows={rows} columns={COLUMNS} selection={selection} itemHeader="Record" />
      )}
      <div className="flex items-center gap-3 border-t border-line pt-2 text-caption text-muted"><span>{plural(rows.length, "record")}</span></div>
      {selection.count > 0 ? <BulkBar selection={selection} actions={buildMaintenanceBulkActions({ onMarkDone: canUpdate ? () => void bulkDone([...selection.selected]) : undefined, onReschedule: canUpdate ? () => resched.setIds([...selection.selected]) : undefined })} noun="record" /> : null}
      <CompleteRecordDialog orgId={asset.organizationId} id={markingDone} open={!!markingDone} onOpenChange={(o) => !o && setMarkingDone(null)} />
      <RescheduleDialog count={resched.ids?.length ?? null} onClose={() => resched.setIds(null)} onSubmit={resched.submit} />
    </div>
  );
}
