"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { BulkEditDialog } from "@/components/assets/bulk-asset-dialogs";
import { MoveDialog, ScheduleServiceDialog } from "@/components/assets/detail/asset-dialogs";
import { ModelPrintLabelsDialog } from "@/components/assets/model-print-labels-dialog";
import { DeleteDialog } from "@/components/ui/delete-dialog";
import { useAssetWrites } from "@/hooks/use-asset-writes";
import { useLocations } from "@/hooks/use-locations";
import { useMaintenanceWrites } from "@/hooks/use-maintenance-writes";
import { useRetireAssets } from "@/hooks/use-retire-assets";
import { useWarehouseWrites } from "@/hooks/use-warehouse-writes";
import { runBulk } from "@/lib/bulk-run";
import { announceListWrite, listWriteTitle, plural } from "@/lib/list-write-toast";
import type { ModelLabel } from "@/lib/model-labels";
import type { ActionMenuSpec, BulkAction } from "@/lib/primitives/types";
import { buildModelAssetActions, buildModelAssetBulkActions } from "@/lib/row-actions/model-tabs";
import { showError } from "@/lib/show-error";
import { useCanDo } from "@/lib/use-permissions";
import type { ModelAsset, ModelBulk } from "./use-model-record";

type Kind = "serialized" | "bulk";
type Target = ModelAsset | ModelBulk;
type Dialog = { kind: "move" | "service" | "labels" | "force" | "edit"; ids: string[] } | null;

/**
 * Every verb the model page's Assets tab offers, over EXISTING writes only: Retire / Reinstate through the
 * shared `useRetireAssets` closure (one exact Undo), Move (each unit's own audited write, one Undo over the
 * batch), Schedule service (one record for the units, its own Undo), Force return, Edit (the bulk dialog),
 * Print labels. No Delete here: Delete is only inside the asset page's Retire dialog, for a bare unit.
 */
export function useModelAssetVerbs({ orgId, kind, targets, modelName, labels, onChanged }: {
  orgId: string | undefined;
  kind: Kind;
  targets: Target[];
  modelName: string;
  labels: ModelLabel[];
  onChanged: () => void;
}) {
  const router = useRouter();
  const may = { update: useCanDo("asset", "update"), maint: useCanDo("maintenance", "create"), checkIn: useCanDo("warehouse", "check_in") };
  const [dialog, setDialog] = useState<Dialog>(null);
  const byId = useMemo(() => new Map(targets.map((t) => [t.id, t])), [targets]);
  const { retireMany, reinstateMany } = useRetireAssets({ onChanged });
  const assets = useAssetWrites();
  const maintenance = useMaintenanceWrites();
  const warehouse = useWarehouseWrites();
  const locationDocs = useLocations(orgId);
  const locationRows = useMemo(() => {
    const locations = locationDocs ?? [];
    const names = new Map(locations.map((l) => [l.id, l.name]));
    return locations.map((l) => ({ id: l.id, name: l.name, type: l.type ?? "", parent: l.parentId ? { name: names.get(l.parentId) ?? "" } : null }));
  }, [locationDocs]);

  const rowOf = (id: string) => {
    const t = byId.get(id);
    return { id, tag: t?.assetTag ?? id, kind, status: t?.status as string | undefined };
  };
  const open = (k: NonNullable<Dialog>["kind"], ids: string[]) => () => setDialog({ kind: k, ids });
  const out = (ids: string[]) => ids.filter((id) => byId.get(id)?.status === "CHECKED_OUT");
  const close = () => setDialog(null);

  function rowMenu(id: string, jobId: string | undefined): ActionMenuSpec {
    const t = byId.get(id);
    return buildModelAssetActions(
      { kind, tag: t?.assetTag ?? id, status: t?.status, hasJob: !!jobId },
      {
        onOpen: () => router.push(kind === "bulk" ? `/assets/registry/${id}?type=bulk` : `/assets/registry/${id}`),
        onEdit: may.update ? () => router.push(kind === "serialized" ? `/assets/registry/${id}?edit=1` : `/assets/models/${t?.modelId}?tab=assets&edit-asset=${id}`) : undefined,
        onOpenJob: jobId ? () => router.push(`/projects/${jobId}`) : undefined,
        onMove: may.update ? open("move", [id]) : undefined,
        onScheduleService: may.maint ? open("service", [id]) : undefined,
        onPrintLabel: open("labels", [id]),
        onForceReturn: may.checkIn ? open("force", [id]) : undefined,
        onRetire: may.update ? () => void retireMany([rowOf(id)]) : undefined,
        onReinstate: may.update ? () => void reinstateMany([rowOf(id)]) : undefined,
      },
    );
  }

  function bulkActions(ids: string[]): BulkAction[] {
    if (kind === "bulk") return buildModelAssetBulkActions({ onRetire: may.update ? () => void retireMany(ids.map(rowOf)) : undefined });
    return buildModelAssetBulkActions({
      onEdit: may.update ? open("edit", ids) : undefined,
      onMove: may.update ? open("move", ids) : undefined,
      onScheduleService: may.maint ? open("service", ids) : undefined,
      onPrintLabels: open("labels", ids),
      forceReturnCount: out(ids).length,
      onForceReturn: may.checkIn ? open("force", out(ids)) : undefined,
      onRetire: may.update ? () => void retireMany(ids.map(rowOf)) : undefined,
    });
  }

  const names = (ids: string[]) => (ids.length === 1 ? (byId.get(ids[0])?.assetTag ?? "asset") : plural(ids.length, "asset"));

  async function move(ids: string[], to: string | null) {
    const changed: { id: string; auditId: string }[] = [];
    const res = await runBulk(ids, {
      name: (id) => byId.get(id)?.assetTag ?? id,
      apply: async (id) => {
        const r = await assets.move(id, to);
        if (r.undoable) changed.push({ id, auditId: r.auditId });
      },
    });
    onChanged();
    announceListWrite({
      title: listWriteTitle(`Moved ${plural(res.done.length, "asset")}`, res.skipped),
      undoneTitle: `Moved ${plural(changed.length, "asset")} back`,
      performUndo: changed.length === 0 ? undefined : async () => {
        const r = await Promise.allSettled(changed.map((c) => assets.undoUpdate(c.id, c.auditId)));
        onChanged();
        const failed = r.filter((x) => x.status === "rejected").length;
        if (failed > 0) return `${plural(changed.length - failed, "asset")} moved back, ${failed} had changed since and ${failed === 1 ? "was" : "were"} left`;
      },
    });
  }

  async function forceReturn(ids: string[]) {
    try {
      const r = await warehouse.bulkForceReturnAssets(ids);
      onChanged();
      toast.success(`Force returned ${plural(r.count, "asset")} to available`);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not force return" });
    }
  }

  const ids = dialog?.ids ?? [];
  const dialogs = (
    <>
      {dialog?.kind === "move" ? (
        <MoveDialog open onOpenChange={(o) => !o && close()} tag={names(ids)} currentLocationId={ids.length === 1 ? ((byId.get(ids[0])?.locationId as string | null | undefined) ?? null) : null} locations={locationRows} onMove={(to) => move(ids, to)} />
      ) : null}
      {dialog?.kind === "service" ? (
        <ScheduleServiceDialog
          open
          onOpenChange={(o) => !o && close()}
          tag={names(ids)}
          onSchedule={async ({ title, scheduledDate }) => {
            try {
              const { id: recordId } = await maintenance.create({ assetIds: ids, type: "PREVENTATIVE", status: "SCHEDULED", title, scheduledDate });
              onChanged();
              announceListWrite({ title: `Scheduled ${title} for ${names(ids)}`, undoneTitle: "Service removed", performUndo: async () => { await maintenance.undoCreate(recordId); onChanged(); } });
            } catch (e) {
              showError(e, { fallbackTitle: "Couldn't schedule the service" });
            }
          }}
        />
      ) : null}
      <ModelPrintLabelsDialog open={dialog?.kind === "labels"} onOpenChange={(o) => !o && close()} modelName={modelName} labels={labels.filter((l) => ids.some((id) => byId.get(id)?.assetTag === l.tag))} />
      {dialog?.kind === "edit" ? <BulkEditDialog open onOpenChange={(o) => !o && close()} selectedIds={new Set(ids)} locations={locationRows} onSuccess={() => { close(); onChanged(); }} /> : null}
      <DeleteDialog
        open={dialog?.kind === "force"}
        onOpenChange={(o) => !o && close()}
        title={`Force return ${names(ids)}?`}
        description="The line on its job is marked returned and the unit goes back to AVAILABLE at its home location. The return check is skipped and the skip is logged. Use this when scanning isn't possible."
        confirmLabel="Force return"
        onConfirm={() => { const list = ids; close(); void forceReturn(list); }}
        pending={false}
      />
    </>
  );

  return { rowMenu, bulkActions, dialogs };
}
