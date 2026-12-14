"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { MoveDialog } from "@/components/assets/detail/asset-dialogs";
import { ModelPrintLabelsDialog } from "@/components/assets/model-print-labels-dialog";
import { BinLabelsDialog, type BinLabel } from "@/components/locations/bin-labels-dialog";
import { MoveContentsDialog, moveTitle, type MoveSource } from "@/components/locations/move-contents-dialog";
import { useAssetWrites } from "@/hooks/use-asset-writes";
import { useLocationWrites } from "@/hooks/use-location-writes";
import { useLocations } from "@/hooks/use-locations";
import { runBulk } from "@/lib/bulk-run";
import { announceListWrite, listWriteTitle, plural } from "@/lib/list-write-toast";
import type { ModelLabel } from "@/lib/model-labels";
import type { ContentsItem } from "@/lib/location-record";
import type { ActionMenuSpec, BulkAction } from "@/lib/primitives/types";
import {
  buildBinActions, buildBinBulkActions, buildContentsActions, buildContentsBulkActions, buildLocationPageActions,
} from "@/lib/row-actions/location-tabs";
import { showError } from "@/lib/show-error";
import { useCanDo } from "@/lib/use-permissions";
import { LocationCountDialog } from "./location-count-dialog";
import { useLocationCount } from "./use-location-count";
import { PutAwayDialog, usePutAway } from "./use-put-away";
import type { LocationDetail } from "./use-location-record";

type Bin = LocationDetail["children"][number];
type Pending = { kind: "unit-move" | "unit-labels"; ids: string[] } | null;

/** Where a Contents row opens: the kit's page, or the unit's. */
export const contentsHref = (i: ContentsItem) => (i.kind === "kit" ? `/kits/${i.id}` : i.kind === "bulk" ? `/assets/registry/${i.id}?type=bulk` : `/assets/registry/${i.id}`);

/** Move contents (one guarded Undo closure per move) and a unit's own audited Move (one Undo over the batch). */
function useMoves(all: { id: string; name: string }[] | undefined, byId: Map<string, ContentsItem>, refetch: () => void) {
  const writes = useLocationWrites();
  const assets = useAssetWrites();
  const moveContents = async (fromIds: string[], toId: string) => {
    const toName = all?.find((l) => l.id === toId)?.name ?? "the new location";
    try {
      const r = await writes.moveContents(fromIds, toId);
      announceListWrite({
        title: moveTitle(r.moved, toName, r.skipped),
        undoneTitle: "Moved back",
        performUndo: async () => {
          const u = await writes.undoMoveContents(r.auditId);
          refetch();
          return u.left > 0 ? `Put back ${plural(u.restored, "item")} · ${u.left} had moved on and stay where they are` : undefined;
        },
      });
      refetch();
    } catch (e) {
      showError(e, { fallbackTitle: "Could not move the contents" });
      throw e;
    }
  };
  const moveUnits = async (ids: string[], to: string | null) => {
    const changed: { id: string; auditId: string }[] = [];
    const res = await runBulk(ids, { name: (id) => byId.get(id)?.assetTag ?? id, apply: async (id) => { const r = await assets.move(id, to); if (r.undoable) changed.push({ id, auditId: r.auditId }); } });
    refetch();
    announceListWrite({
      title: listWriteTitle(`Moved ${plural(res.done.length, "asset")}`, res.skipped),
      undoneTitle: `Moved ${plural(changed.length, "asset")} back`,
      performUndo: changed.length === 0 ? undefined : async () => {
        const r = await Promise.allSettled(changed.map((c) => assets.undoUpdate(c.id, c.auditId)));
        refetch();
        const failed = r.filter((x) => x.status === "rejected").length;
        if (failed > 0) return `${plural(changed.length - failed, "asset")} moved back, ${failed} had changed since and ${failed === 1 ? "was" : "were"} left`;
      },
    });
  };
  return { moveContents, moveUnits };
}

/** Delete and Set as default: the existing guarded writes (Set as default has the exact `undoUpdate`). */
function useLocationEdits(location: LocationDetail, refetch: () => void) {
  const writes = useLocationWrites();
  const remove = async (id: string, name: string, then: () => void) => {
    try {
      await writes.remove(id);
      toast.success(`Deleted ${name}`);
      then();
    } catch (e) {
      showError(e, { fallbackTitle: "Could not delete" });
    }
  };
  const setDefault = async () => {
    try {
      const r = await writes.update(location.id, {
        name: location.name, address: location.address ?? "", latitude: location.latitude, longitude: location.longitude, type: location.type as never,
        isDefault: true, notes: location.notes ?? "", parentId: location.parent?.id ?? null, tags: location.tags ?? [], capacity: location.capacity ?? undefined,
      });
      refetch();
      announceListWrite({ title: `${location.name} is now the default location`, undoneTitle: "Default restored", performUndo: r.undoable ? async () => { await writes.undoUpdate(location.id, r.auditId); refetch(); } : undefined });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not set the default" });
    }
  };
  return { remove, setDefault };
}

function useMay() {
  const update = useCanDo("location", "update");
  const asset = useCanDo("asset", "update");
  const bulk = useCanDo("bulkAsset", "update");
  const kit = useCanDo("kit", "update");
  return { update, maint: useCanDo("maintenance", "create"), create: useCanDo("location", "create"), delete: useCanDo("location", "delete"), asset, move: update && asset && bulk && kit };
}

/** The printable labels of the chosen units (a kit has none). */
function labelsOf(ids: string[], byId: Map<string, ContentsItem>): ModelLabel[] {
  return ids.flatMap((id) => {
    const c = byId.get(id);
    return c && c.kind !== "kit" ? [{ kind: c.kind === "bulk" ? ("bulk" as const) : ("serialized" as const), tag: c.assetTag, caption: c.name || c.assetTag }] : [];
  });
}

/** The move dialogs' destination rows: each location with its parent's name. */
function destinationRows(all: { id: string; name: string; type?: string | null; parentId?: string | null }[] | undefined) {
  const list = all ?? [];
  const names = new Map(list.map((l) => [l.id, l.name]));
  return list.map((l) => ({ id: l.id, name: l.name, type: l.type ?? "", parent: l.parentId ? { name: names.get(l.parentId) ?? "" } : null }));
}

type DestRow = ReturnType<typeof destinationRows>[number];

/** Move one unit (its tag, and where it is now) or several (`n assets`). */
function UnitMoveDialog({ ids, byId, locationId, rows, onClose, onMove }: {
  ids: string[];
  byId: Map<string, ContentsItem>;
  locationId: string;
  rows: DestRow[];
  onClose: () => void;
  onMove: (ids: string[], to: string | null) => Promise<void>;
}) {
  const one = ids.length === 1 ? byId.get(ids[0]) : undefined;
  return <MoveDialog open onOpenChange={(o) => { if (!o) onClose(); }} tag={one ? one.assetTag : plural(ids.length, "asset")} currentLocationId={one ? (one.binId ?? locationId) : null} locations={rows} onMove={(to) => onMove(ids, to)} />;
}

/** The dialogs the verbs open, in one place: Move contents, bin labels, a unit's Move, a unit's labels. */
function VerbDialogs({ location, all, moveFrom, setMoveFrom, labels, setLabels, pending, setPending, byId, moves, refetch }: {
  location: LocationDetail;
  all: { id: string; name: string; type?: string | null; parentId?: string | null }[] | undefined;
  moveFrom: MoveSource[] | null;
  setMoveFrom: (s: MoveSource[] | null) => void;
  labels: BinLabel[] | null;
  setLabels: (l: BinLabel[] | null) => void;
  pending: Pending;
  setPending: (p: Pending) => void;
  byId: Map<string, ContentsItem>;
  moves: ReturnType<typeof useMoves>;
  refetch: () => void;
}) {
  const writes = useLocationWrites();
  const ids = pending?.ids ?? [];
  const unitLabels = pending?.kind === "unit-labels" ? labelsOf(ids, byId) : [];
  const rows = destinationRows(all);
  const onPrinted = async (printed: string[]) => {
    if (printed.length === 0) return;
    try {
      await writes.setLabelsPrinted(printed);
      toast.success(`Printed ${plural(printed.length, "bin label")}`);
      refetch();
    } catch (e) {
      showError(e, { fallbackTitle: "Could not record the print" });
    }
  };
  return (
    <>
      <MoveContentsDialog sources={moveFrom} destinations={rows.map((r) => ({ id: r.id, name: r.name }))} onClose={() => setMoveFrom(null)} onMove={(to) => moves.moveContents((moveFrom ?? []).map((s) => s.id), to)} />
      <BinLabelsDialog labels={labels} origin={typeof window === "undefined" ? "" : window.location.origin} onClose={() => setLabels(null)} onPrinted={onPrinted} />
      {pending?.kind === "unit-move" ? <UnitMoveDialog ids={ids} byId={byId} locationId={location.id} rows={rows} onClose={() => setPending(null)} onMove={moves.moveUnits} /> : null}
      <ModelPrintLabelsDialog open={pending?.kind === "unit-labels"} onOpenChange={(o) => { if (!o) setPending(null); }} modelName={location.name} labels={unitLabels} />
    </>
  );
}

/**
 * Every verb the location record offers, over EXISTING writes only: Move contents, Print bin labels
 * (stamps `labelPrintedAt`, no Undo: a reprint is the correction), Set as default and Delete, and a
 * unit's own audited Move. A verb the caller may not do is absent from its menu.
 */
export function useLocationVerbs(orgId: string | undefined, location: LocationDetail, contents: ContentsItem[], refetch: () => void) {
  const router = useRouter();
  const all = useLocations(orgId);
  const may = useMay();
  const [moveFrom, setMoveFrom] = useState<MoveSource[] | null>(null);
  const [labels, setLabels] = useState<BinLabel[] | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const byId = useMemo(() => new Map(contents.map((c) => [c.id, c])), [contents]);
  const moves = useMoves(all, byId, refetch);
  const edits = useLocationEdits(location, refetch);
  const putAway = usePutAway(orgId, location.id, location.name, (id) => location.children.find((b) => b.id === id)?.name, refetch);
  // After usePutAway: the later ScanTarget registration wins, and the count hands a scan back to put-away while it is closed.
  const count = useLocationCount({
    orgId, placeId: location.id, placeName: location.name, bins: location.children.map((b) => ({ id: b.id, name: b.name })),
    fallbackScan: (raw) => void putAway.putAway(raw), fallbackPanel: putAway.livePanel, onChanged: refetch, mayMove: may.asset, mayReport: may.maint,
  });
  const isBin = location.parent != null;
  const stored = location._count.assets + location._count.bulkAssets + location._count.kits;
  const binLabel = (b: Bin): BinLabel => ({ id: b.id, name: b.name, printed: b.labelState === "printed" });
  const ownLabels = () => setLabels(isBin ? [{ id: location.id, name: location.name, printed: location.labelState === "printed" }] : location.children.map(binLabel));
  const openEdit = may.update ? () => router.replace(`/locations/${location.id}?edit=1`) : undefined;
  const binsOf = (ids: string[]) => location.children.filter((b) => ids.includes(b.id));
  const source = (b: { id: string; name: string; stored: number }): MoveSource => ({ id: b.id, name: b.name, stored: b.stored });

  const pageMenu: ActionMenuSpec = buildLocationPageActions({
    title: location.name, isBin, isDefault: location.isDefault, onEdit: openEdit,
    // Put away takes the one scan pipeline (a serialised unit moved in, with its exact Undo): it needs the unit Move permission.
    onPutAway: may.asset ? putAway.openDialog : undefined,
    onStartCount: count.openCount,
    onAddBin: may.create && !isBin ? () => router.replace(`/locations/${location.id}?new=1&parent=${location.id}`) : undefined,
    onMoveContents: may.move ? () => setMoveFrom([source({ id: location.id, name: location.name, stored })]) : undefined,
    onPrintLabels: may.update ? ownLabels : undefined,
    onSetDefault: may.update ? () => void edits.setDefault() : undefined,
    onDelete: may.delete ? () => void edits.remove(location.id, location.name, () => router.push("/locations")) : undefined,
  });
  const contentsMenu = (i: ContentsItem): ActionMenuSpec => buildContentsActions({
    kind: i.kind,
    onOpen: () => router.push(contentsHref(i)),
    onMove: may.asset ? () => setPending({ kind: "unit-move", ids: [i.id] }) : undefined,
    onPrintLabel: () => setPending({ kind: "unit-labels", ids: [i.id] }),
  });
  const contentsBulk = (ids: string[]): BulkAction[] => {
    const units = ids.filter((id) => byId.get(id)?.kind === "asset");
    return buildContentsBulkActions({ onMove: may.asset && units.length > 0 ? () => setPending({ kind: "unit-move", ids: units }) : undefined, onPrintLabels: () => setPending({ kind: "unit-labels", ids }) });
  };
  const binMenu = (b: Bin): ActionMenuSpec => buildBinActions({
    title: b.name,
    onOpen: () => router.push(`/locations/${b.id}`),
    onMoveContents: may.move ? () => setMoveFrom([source(b)]) : undefined,
    onPrintLabel: may.update ? () => setLabels([binLabel(b)]) : undefined,
    onDelete: may.delete ? () => void edits.remove(b.id, b.name, refetch) : undefined,
  });
  const binBulk = (ids: string[]): BulkAction[] => buildBinBulkActions({
    onPrintLabels: may.update ? () => setLabels(binsOf(ids).map(binLabel)) : undefined,
    onMoveContents: may.move ? () => setMoveFrom(binsOf(ids).map(source)) : undefined,
  });
  const dialogs = <><VerbDialogs location={location} all={all} moveFrom={moveFrom} setMoveFrom={setMoveFrom} labels={labels} setLabels={setLabels} pending={pending} setPending={setPending} byId={byId} moves={moves} refetch={refetch} />{count.shellPanel}</>;
  const putAwayDialog = <PutAwayDialog open={putAway.dialogOpen} onClose={putAway.closeDialog} placeName={location.name} bins={location.children.map((b) => ({ id: b.id, name: b.name }))} binId={putAway.binId} onBin={putAway.setBinId} onScan={(raw) => void putAway.putAway(raw)} cameraPanel={putAway.livePanel} />;
  const countDialog = <LocationCountDialog v={count} placeName={location.name} bins={location.children.map((b) => ({ id: b.id, name: b.name }))} />;
  return { countDialog, startCount: count.openCount, putAwayDialog, putAwayOpen: may.asset ? putAway.openDialog : undefined, pageMenu, openEdit, contentsMenu, contentsBulk, binMenu, binBulk, printLabels: may.update ? ownLabels : undefined, dialogs };
}
