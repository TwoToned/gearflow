"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { BulkEditDialog } from "@/components/assets/bulk-asset-dialogs";
import { MoveDialog, ScheduleServiceDialog } from "@/components/assets/detail/asset-dialogs";
import { ModelPrintLabelsDialog } from "@/components/assets/model-print-labels-dialog";
import { DeleteDialog } from "@/components/ui/delete-dialog";
import { useAssetWrites } from "@/hooks/use-asset-writes";
import { useBulkAssetWrites } from "@/hooks/use-bulk-asset-writes";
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
import { BackOnStockDialog, type BackOnStockBucket } from "./back-on-stock-dialog";

type Kind = "serialized" | "bulk";
type Target = ModelAsset | ModelBulk;
type DialogKind = "move" | "service" | "labels" | "force" | "edit";
type Dialog = { kind: DialogKind; ids: string[] } | null;

const openHref = (kind: Kind, id: string) => (kind === "bulk" ? `/assets/registry/${id}?type=bulk` : `/assets/registry/${id}`);
/** Edit is a sheet over the record: the unit's own page, or this model's page for bulk stock (D31, D62). */
const editHref = (kind: Kind, id: string, modelId: string | undefined) =>
  kind === "serialized" ? `/assets/registry/${id}?edit=1` : `/assets/models/${modelId}?tab=assets&edit-asset=${id}`;

interface Names { byId: Map<string, Target>; onChanged: () => void }

/** The batch writes (Move, Schedule service, Force return) over existing mutations; each refreshes the page and its Undo does too. */
function useBatchWrites({ byId, onChanged }: Names) {
  const assets = useAssetWrites();
  const maintenance = useMaintenanceWrites();
  const warehouse = useWarehouseWrites();
  const tag = (id: string) => byId.get(id)?.assetTag ?? id;

  async function move(ids: string[], to: string | null) {
    const changed: { id: string; auditId: string }[] = [];
    const res = await runBulk(ids, {
      name: tag,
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

  async function schedule(ids: string[], label: string, v: { title: string; scheduledDate: string }) {
    try {
      const { id: recordId } = await maintenance.create({ assetIds: ids, type: "PREVENTATIVE", status: "SCHEDULED", title: v.title, scheduledDate: v.scheduledDate });
      onChanged();
      announceListWrite({ title: `Scheduled ${v.title} for ${label}`, undoneTitle: "Service removed", performUndo: async () => { await maintenance.undoCreate(recordId); onChanged(); } });
    } catch (e) {
      showError(e, { fallbackTitle: "Couldn't schedule the service" });
    }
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

  return { move, schedule, forceReturn };
}

type BackOnStockTarget = { id: string; tag: string; held: number; bucket: BackOnStockBucket };

const BACK_ON_STOCK_TOAST: Record<BackOnStockBucket, { undone: string; error: string }> = {
  missing: { undone: "missing again", error: "Couldn't mark them found" },
  damaged: { undone: "damaged again", error: "Couldn't mark them repaired" },
};

/** `Mark found…` / `Mark repaired…` on bulk stock: ONE write, ONE toast whose Undo is the existing exact `undoUpdate` (ids only). */
function useBackOnStock(onChanged: () => void) {
  const bulk = useBulkAssetWrites();
  const [target, setTarget] = useState<BackOnStockTarget | null>(null);
  const [pending, setPending] = useState(false);
  const confirm = async (count: number) => {
    if (!target) return;
    setPending(true);
    const words = BACK_ON_STOCK_TOAST[target.bucket];
    try {
      const r = target.bucket === "missing" ? await bulk.markFound(target.id, count) : await bulk.markRepaired(target.id, count);
      onChanged();
      announceListWrite({
        title: `${count} ${target.tag} back on the shelf`,
        undoneTitle: `${count} ${target.tag} ${words.undone}`,
        performUndo: r.undoable ? async () => { await bulk.undoUpdate(target.id, r.auditId); onChanged(); } : undefined,
      });
      setTarget(null);
    } catch (e) {
      showError(e, { fallbackTitle: words.error });
    } finally {
      setPending(false);
    }
  };
  const dialog = target
    ? <BackOnStockDialog bucket={target.bucket} tag={target.tag} held={target.held} pending={pending} onConfirm={(n) => void confirm(n)} onCancel={() => setTarget(null)} />
    : null;
  return { open: setTarget, dialog };
}

function useLocationRows(orgId: string | undefined) {
  const docs = useLocations(orgId);
  return useMemo(() => {
    const list = docs ?? [];
    const names = new Map(list.map((l) => [l.id, l.name]));
    return list.map((l) => ({ id: l.id, name: l.name, type: l.type ?? "", parent: l.parentId ? { name: names.get(l.parentId) ?? "" } : null }));
  }, [docs]);
}

type Batch = ReturnType<typeof useBatchWrites>;

function VerbDialogs({ dialog, close, byId, orgId, modelName, labels, onChanged, batch }: {
  dialog: Dialog;
  close: () => void;
  byId: Map<string, Target>;
  orgId: string | undefined;
  modelName: string;
  labels: ModelLabel[];
  onChanged: () => void;
  batch: Batch;
}) {
  const locationRows = useLocationRows(orgId);
  const ids = dialog?.ids ?? [];
  const { label, only } = describe(ids, byId);
  const onOpenChange = (o: boolean) => { if (!o) close(); };
  const is = (k: DialogKind) => dialog?.kind === k;
  const tags = new Set(ids.map((id) => byId.get(id)?.assetTag));
  return (
    <>
      {is("move") ? <MoveDialog open onOpenChange={onOpenChange} tag={label} currentLocationId={only} locations={locationRows} onMove={(to) => batch.move(ids, to)} /> : null}
      {is("service") ? <ScheduleServiceDialog open onOpenChange={onOpenChange} tag={label} onSchedule={(v) => batch.schedule(ids, label, v)} /> : null}
      <ModelPrintLabelsDialog open={is("labels")} onOpenChange={onOpenChange} modelName={modelName} labels={labels.filter((l) => tags.has(l.tag))} />
      {is("edit") ? <BulkEditDialog open onOpenChange={onOpenChange} selectedIds={new Set(ids)} locations={locationRows} onSuccess={() => { close(); onChanged(); }} /> : null}
      <ForceReturnDialog open={is("force")} onOpenChange={onOpenChange} label={label} onConfirm={() => { close(); void batch.forceReturn(ids); }} />
    </>
  );
}

/** What a dialog calls its target: the tag of one unit (and where it is now), or `n assets`. */
function describe(ids: string[], byId: Map<string, Target>): { label: string; only: string | null } {
  const one = ids.length === 1 ? byId.get(ids[0]) : undefined;
  return { label: one ? one.assetTag : plural(ids.length, "asset"), only: (one?.locationId as string | null | undefined) ?? null };
}

function ForceReturnDialog({ open, onOpenChange, label, onConfirm }: { open: boolean; onOpenChange: (o: boolean) => void; label: string; onConfirm: () => void }) {
  return (
    <DeleteDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Force return ${label}?`}
      description="The line on its job is marked returned and the unit goes back to AVAILABLE at its home location. The return check is skipped and the skip is logged. Use this when scanning isn't possible."
      confirmLabel="Force return"
      onConfirm={onConfirm}
      pending={false}
    />
  );
}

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
  const may = { update: useCanDo("asset", "update"), maint: useCanDo("maintenance", "create"), checkIn: useCanDo("warehouse", "check_in"), bulk: useCanDo("bulkAsset", "update") };
  const [dialog, setDialog] = useState<Dialog>(null);
  const byId = useMemo(() => new Map(targets.map((t) => [t.id, t])), [targets]);
  const { retireMany, reinstateMany } = useRetireAssets({ onChanged });
  const batch = useBatchWrites({ byId, onChanged });
  const backOnStock = useBackOnStock(onChanged);

  const rowOf = (id: string) => ({ id, tag: byId.get(id)?.assetTag ?? id, kind, status: byId.get(id)?.status as string | undefined });
  const open = (k: DialogKind, ids: string[]) => () => setDialog({ kind: k, ids });
  const out = (ids: string[]) => ids.filter((id) => byId.get(id)?.status === "CHECKED_OUT");
  const retire = (ids: string[]) => (may.update ? () => void retireMany(ids.map(rowOf)) : undefined);

  /** A bulk row's off-stock counts and the verbs that put them back (absent unless held and permitted). */
  function backOnStockVerbs(id: string, tag: string) {
    const t = byId.get(id);
    const missing = (t && "missingQuantity" in t ? t.missingQuantity : 0) ?? 0;
    const damaged = (t && "damagedQuantity" in t ? t.damagedQuantity : 0) ?? 0;
    const verb = (held: number, bucket: BackOnStockBucket) => (may.bulk && held > 0 ? () => backOnStock.open({ id, tag, held, bucket }) : undefined);
    return { missing, damaged, onMarkFound: verb(missing, "missing"), onMarkRepaired: verb(damaged, "damaged") };
  }

  function rowMenu(id: string, jobId: string | undefined): ActionMenuSpec {
    const t = byId.get(id);
    const tag = t?.assetTag ?? id;
    const { missing, damaged, onMarkFound, onMarkRepaired } = backOnStockVerbs(id, tag);
    return buildModelAssetActions(
      { kind, tag, status: t?.status, hasJob: !!jobId, missing, damaged },
      {
        onOpen: () => router.push(openHref(kind, id)),
        onEdit: may.update ? () => router.push(editHref(kind, id, t?.modelId)) : undefined,
        onOpenJob: jobId ? () => router.push(`/projects/${jobId}`) : undefined,
        onMove: may.update ? open("move", [id]) : undefined,
        onScheduleService: may.maint ? open("service", [id]) : undefined,
        onPrintLabel: open("labels", [id]),
        onForceReturn: may.checkIn ? open("force", [id]) : undefined,
        onRetire: retire([id]),
        onReinstate: may.update ? () => void reinstateMany([rowOf(id)]) : undefined,
        onMarkFound,
        onMarkRepaired,
      },
    );
  }

  function bulkActions(ids: string[]): BulkAction[] {
    if (kind === "bulk") return buildModelAssetBulkActions({ onRetire: retire(ids) });
    return buildModelAssetBulkActions({
      onEdit: may.update ? open("edit", ids) : undefined,
      onMove: may.update ? open("move", ids) : undefined,
      onScheduleService: may.maint ? open("service", ids) : undefined,
      onPrintLabels: open("labels", ids),
      forceReturnCount: out(ids).length,
      onForceReturn: may.checkIn ? open("force", out(ids)) : undefined,
      onRetire: retire(ids),
    });
  }

  const dialogs = (
    <>
      <VerbDialogs dialog={dialog} close={() => setDialog(null)} byId={byId} orgId={orgId} modelName={modelName} labels={labels} onChanged={onChanged} batch={batch} />
      {backOnStock.dialog}
    </>
  );
  return { rowMenu, bulkActions, dialogs };
}
