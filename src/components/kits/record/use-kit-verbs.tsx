"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { ModelPrintLabelsDialog } from "@/components/assets/model-print-labels-dialog";
import { DeleteKitDialog } from "@/components/kits/delete-kit-dialog";
import { KitRepairPicker } from "@/components/kits/record/kit-repair-picker";
import { DeleteDialog } from "@/components/ui/delete-dialog";
import { ReportIssueDialog } from "@/components/warehouse/report-issue-dialog";
import { scanHref } from "@/lib/scan-page";
import { useKitWrites } from "@/hooks/use-kit-writes";
import { useWarehouseWrites } from "@/hooks/use-warehouse-writes";
import { runBulk } from "@/lib/bulk-run";
import type { KitMember } from "@/lib/kit-record";
import type { NativeKitDetail } from "@/lib/kit-detail-reconstruct";
import { announceListWrite, listWriteTitle, plural } from "@/lib/list-write-toast";
import type { ActionMenuSpec, BulkAction } from "@/lib/primitives/types";
import { buildKitMemberActions, buildKitMemberBulkActions, buildKitPageActions } from "@/lib/row-actions/kit-record";
import { showError } from "@/lib/show-error";
import { useCanDo } from "@/lib/use-permissions";

type Dialog = "force" | "labels" | "delete" | "add" | "addBulk" | "repairPick" | { repair: { assetId: string; tag: string } } | null;

/** Page-level `Book a repair…` exists only for a caller who may create maintenance AND a kit with a tagged unit to repair. */
const repairPickerHandler = (may: boolean, units: number, open: () => void) => (may && units > 0 ? open : undefined);

/** Run a kit write, toast its outcome, refresh nothing by hand (the page subscribes live). */
async function attempt(fn: () => Promise<unknown>, ok: string, fallback: string) {
  try {
    await fn();
    toast.success(ok);
  } catch (e) {
    showError(e, { fallbackTitle: fallback });
  }
}

/** The kit's lifecycle writes over the existing `useKitWrites` / warehouse hooks. */
function useKitActions(kit: NativeKitDetail) {
  const writes = useKitWrites();
  const warehouse = useWarehouseWrites();
  /** Clears the reported-missing marker (the ONLY way it clears); the toast's Undo is the one exact server call. */
  const markComplete = async () => {
    try {
      const r = await writes.markComplete(kit.id);
      if (!r.changed) return void toast("This kit was already complete");
      announceListWrite({ title: `Marked ${kit.assetTag} complete`, undoneTitle: "Reported missing again", performUndo: async () => void (await writes.undoMarkComplete(kit.id, r.auditId)) });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not mark the kit complete" });
    }
  };
  /** Reinstate is its own write (a kit leaves RETIRED only here); the toast's Undo retires it again, exactly. */
  const reinstate = async () => {
    try {
      const r = await writes.reinstate(kit.id);
      announceListWrite({ title: `${kit.assetTag} is back on the register (it comes back empty)`, undoneTitle: `Retired ${kit.assetTag} again`, performUndo: async () => void (await writes.undoReinstate(kit.id, r.auditId)) });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not reinstate the kit" });
    }
  };
  /** Retire releases every member; its Undo puts the kit and each of them back (refused, naming why, if any moved on). */
  const retire = async () => {
    try {
      const r = await writes.archive(kit.id);
      announceListWrite({ title: `Retired ${kit.assetTag}`, undoneTitle: `${kit.assetTag} is back, members restored`, performUndo: async () => void (await writes.undoArchive(kit.id, r.auditId)) });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not retire the kit" });
    }
  };
  return {
    markComplete,
    reinstate,
    retire,
    forceReturn: () => attempt(() => warehouse.forceReturnKit(kit.id), "Kit force returned to available", "Could not force return"),
  };
}

/** Remove from kit: one member, or the selected ones in a batch that names what it skipped. */
function useRemoveMembers(kitId: string) {
  const writes = useKitWrites();
  return async (members: KitMember[]) => {
    const auditIds: string[] = [];
    const res = await runBulk(members.map((m) => m.rowId), {
      name: (id) => members.find((m) => m.rowId === id)?.tag ?? id,
      apply: async (id) => {
        const m = members.find((x) => x.rowId === id)!;
        const r = m.kind === "asset" ? await writes.removeSerializedItem(kitId, m.memberId) : await writes.removeBulkItem(kitId, m.rowId);
        auditIds.push(r.auditId);
      },
    });
    // ONE Undo for the batch: each removal is put back from its own audit row (a refusal names what moved on).
    announceListWrite({
      title: listWriteTitle(`Removed ${plural(res.done.length, "item")} from the kit`, res.skipped),
      undoneTitle: `Put ${plural(auditIds.length, "item")} back in the kit`,
      performUndo: auditIds.length ? async () => { for (const id of auditIds) await writes.undoRemove(kitId, id); } : undefined,
    });
  };
}

function KitDialogs({ kit, dialog, setDialog, onForceReturn }: { kit: NativeKitDetail; dialog: Dialog; setDialog: (d: Dialog) => void; onForceReturn: () => Promise<void> }) {
  const router = useRouter();
  const label = kit.name || kit.assetTag;
  const toggle = (d: NonNullable<Dialog>) => (o: boolean) => setDialog(o ? d : null);
  return (
    <>
      <DeleteDialog
        open={dialog === "force"}
        onOpenChange={toggle("force")}
        title="Force return this kit?"
        description="All job assignments for the kit and its contents will be marked as returned. The kit moves back to available. Use when scanning isn't possible."
        confirmLabel="Force return kit"
        onConfirm={() => { setDialog(null); void onForceReturn(); }}
        pending={false}
      />
      <DeleteKitDialog kitId={kit.id} kitLabel={label} open={dialog === "delete"} onOpenChange={toggle("delete")} onDeleted={() => router.push("/kits")} />
      <KitRepairPicker
        open={dialog === "repairPick"}
        onOpenChange={toggle("repairPick")}
        units={kit.serializedItems.map((si) => ({ assetId: si.assetId, tag: si.asset.assetTag, name: si.asset.model?.name ?? "" }))}
        onPick={(u) => setDialog({ repair: { assetId: u.assetId, tag: u.tag } })}
      />
      <ReportIssueDialog
        open={typeof dialog === "object" && dialog != null}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        targetLabel={typeof dialog === "object" && dialog ? dialog.repair.tag : ""}
        assetId={typeof dialog === "object" && dialog ? dialog.repair.assetId : undefined}
      />
      <ModelPrintLabelsDialog open={dialog === "labels"} onOpenChange={toggle("labels")} modelName={label} labels={[{ kind: "serialized", tag: kit.assetTag, caption: label }]} />
    </>
  );
}

/**
 * Every verb the kit record offers, over EXISTING writes only. A verb the caller may not do is absent.
 * Mark complete, Retire, Reinstate and Remove from kit each toast with an exact server Undo (`kitUndoWrites.ts`,
 * from the write's own audit row). Per-item Mark missing / present is deliberately NOT a verb: a kit's state is
 * derived (CLAUDE.md "Kit state is DERIVED"). The kit's state is the server's derived state, never read here.
 */
export function useKitVerbs(kit: NativeKitDetail, retired: boolean, reportedMissing: boolean) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog>(null);
  const may = { scan: useCanDo("warehouse", "scan"), repair: useCanDo("maintenance", "create"), update: useCanDo("kit", "update"), create: useCanDo("kit", "create"), remove: useCanDo("kit", "delete") };
  const actions = useKitActions(kit);
  const removeMembers = useRemoveMembers(kit.id);
  const openEdit = may.update ? () => router.replace(`/kits/${kit.id}?edit=1`) : undefined;

  // Check by scanning is the Scan page's check form loaded on this kit (the one scan pipeline), not a second camera.
  const checkByScanning = may.scan ? () => router.push(scanHref({ mode: "check", tag: kit.assetTag })) : undefined;
  const repairPicker = repairPickerHandler(may.repair, kit.serializedItems.length, () => setDialog("repairPick"));
  const pageMenu: ActionMenuSpec = buildKitPageActions({
    label: kit.assetTag, retired, isOut: kit.status === "CHECKED_OUT", reportedMissing,
    onMarkComplete: may.update ? () => void actions.markComplete() : undefined,
    onCheckByScanning: checkByScanning,
    onPrintLabel: () => setDialog("labels"),
    onBookRepair: repairPicker,
    onDuplicate: may.create ? () => router.replace(`/kits/${kit.id}?copy=1`) : undefined,
    onForceReturn: may.update ? () => setDialog("force") : undefined,
    onRetire: may.update ? () => void actions.retire() : undefined,
    onReinstate: may.update ? () => void actions.reinstate() : undefined,
    onDelete: may.remove ? () => setDialog("delete") : undefined,
  });
  const memberMenu = (m: KitMember): ActionMenuSpec =>
    buildKitMemberActions({
      kind: m.kind, tag: m.tag,
      onOpen: () => router.push(m.kind === "asset" ? `/assets/registry/${m.memberId}` : `/assets/registry/${m.memberId}?type=bulk`),
      onBookRepair: may.repair ? () => setDialog({ repair: { assetId: m.memberId, tag: m.tag } }) : undefined,
      onRemove: may.update ? () => void removeMembers([m]) : undefined,
    });
  const memberBulk = (rows: KitMember[]): BulkAction[] => buildKitMemberBulkActions(may.update ? () => void removeMembers(rows) : undefined);

  const dialogs = <KitDialogs kit={kit} dialog={dialog} setDialog={setDialog} onForceReturn={actions.forceReturn} />;
  return { checkByScanning, pageMenu, openEdit, memberMenu, memberBulk, dialog, setDialog, dialogs, markComplete: may.update ? () => void actions.markComplete() : undefined, mayUpdate: may.update };
}
