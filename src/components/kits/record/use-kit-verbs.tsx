"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { ModelPrintLabelsDialog } from "@/components/assets/model-print-labels-dialog";
import { DeleteKitDialog } from "@/components/kits/delete-kit-dialog";
import { DeleteDialog } from "@/components/ui/delete-dialog";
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

type Dialog = "force" | "labels" | "delete" | "add" | "addBulk" | null;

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
  const reinstate = () =>
    attempt(() => writes.update(kit.id, {
      name: kit.name, assetTag: kit.assetTag, status: "AVAILABLE", condition: kit.condition as "GOOD",
      description: kit.description || undefined, categoryId: kit.categoryId || undefined, locationId: kit.locationId || undefined,
      weight: kit.weight ?? undefined, caseType: kit.caseType || undefined, caseDimensions: kit.caseDimensions || undefined,
      notes: kit.notes || undefined, purchaseDate: kit.purchaseDate ?? undefined, purchasePrice: kit.purchasePrice ?? undefined,
    }), `${kit.assetTag} is back on the register`, "Could not reinstate the kit");
  return {
    markComplete,
    reinstate,
    retire: () => attempt(() => writes.archive(kit.id), `Retired ${kit.assetTag}`, "Could not retire the kit"),
    forceReturn: () => attempt(() => warehouse.forceReturnKit(kit.id), "Kit force returned to available", "Could not force return"),
  };
}

/** Remove from kit: one member, or the selected ones in a batch that names what it skipped. */
function useRemoveMembers(kitId: string) {
  const writes = useKitWrites();
  return async (members: KitMember[]) => {
    const res = await runBulk(members.map((m) => m.rowId), {
      name: (id) => members.find((m) => m.rowId === id)?.tag ?? id,
      apply: async (id) => {
        const m = members.find((x) => x.rowId === id)!;
        if (m.kind === "asset") await writes.removeSerializedItem(kitId, m.memberId);
        else await writes.removeBulkItem(kitId, m.rowId);
      },
    });
    toast.success(listWriteTitle(`Removed ${plural(res.done.length, "item")} from the kit`, res.skipped));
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
      <ModelPrintLabelsDialog open={dialog === "labels"} onOpenChange={toggle("labels")} modelName={label} labels={[{ kind: "serialized", tag: kit.assetTag, caption: label }]} />
    </>
  );
}

/**
 * Every verb the kit record offers, over EXISTING writes only. A verb the caller may not do is absent.
 * Mark complete keeps its exact Undo; Retire / Reinstate / Remove have none (no exact reverse is built:
 * listed under Needs backend). The kit's state is the server's derived state, never read here.
 */
export function useKitVerbs(kit: NativeKitDetail, retired: boolean, reportedMissing: boolean) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog>(null);
  const may = { update: useCanDo("kit", "update"), create: useCanDo("kit", "create"), remove: useCanDo("kit", "delete") };
  const actions = useKitActions(kit);
  const removeMembers = useRemoveMembers(kit.id);
  const openEdit = may.update ? () => router.replace(`/kits/${kit.id}?edit=1`) : undefined;

  const pageMenu: ActionMenuSpec = buildKitPageActions({
    label: kit.assetTag, retired, isOut: kit.status === "CHECKED_OUT", reportedMissing,
    onMarkComplete: may.update ? () => void actions.markComplete() : undefined,
    onPrintLabel: () => setDialog("labels"),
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
      onRemove: may.update ? () => void removeMembers([m]) : undefined,
    });
  const memberBulk = (rows: KitMember[]): BulkAction[] => buildKitMemberBulkActions(may.update ? () => void removeMembers(rows) : undefined);

  const dialogs = <KitDialogs kit={kit} dialog={dialog} setDialog={setDialog} onForceReturn={actions.forceReturn} />;
  return { pageMenu, openEdit, memberMenu, memberBulk, dialog, setDialog, dialogs, markComplete: may.update ? () => void actions.markComplete() : undefined, mayUpdate: may.update };
}
