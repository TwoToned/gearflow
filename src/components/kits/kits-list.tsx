"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { api } from "../../../convex/_generated/api";
import { ListThumb } from "@/components/media/list-thumb";
import { oneLineCells, ToneText, TwoLineCell } from "@/components/ui/list-cells";
import { gearListSwitchMenu } from "@/lib/list-views/gear-lists";
import { ListPage } from "@/components/ui/list-page";
import type { ListPrimary } from "@/components/ui/list-page-parts";
import { UrlSavedViewsMenu } from "@/components/ui/url-saved-views";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useCategories } from "@/hooks/use-categories";
import { useKeyboardShortcut } from "@/hooks/use-keyboard-shortcut";
import { useListUrlState } from "@/hooks/use-list-url-state";
import { useLocations } from "@/hooks/use-locations";
import { useOrgTags } from "@/hooks/use-org-tags";
import { usePaginatedTableResult } from "@/hooks/use-paginated-table-result";
import { useStableNow } from "@/hooks/use-stable-now";
import { KitSheetHost } from "@/components/kits/kit-sheet-host";
import { useKitWrites } from "@/hooks/use-kit-writes";
import { useWarehouseWrites } from "@/hooks/use-warehouse-writes";
import { useActiveOrganization } from "@/lib/auth-client";
import { toCsv } from "@/lib/csv";
import { runBulk } from "@/lib/bulk-run";
import { Download } from "lucide-react";
import { downloadCsv as downloadViewCsv } from "@/lib/download-csv";
import { exportKitsView } from "@/server/list-export-gear";
import { withPatch } from "@/lib/list-url-state";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import {
  KITS_SPEC,
  KIT_COLUMNS,
  KIT_ITEM_HEADER,
  KIT_ITEM_SORT_KEY,
  kitFilters,
  completeCell,
  kitRowOf,
  kitSegments,
  kitsQueryArgs,
  type KitSource,
} from "@/lib/list-views/kits";
import { announceListWrite, listWriteTitle, plural } from "@/lib/list-write-toast";
import { buildKitActions, buildKitBulkActions } from "@/lib/row-actions/kit";
import { showError } from "@/lib/show-error";
import { useCanDo } from "@/lib/use-permissions";

/** `Export this view (CSV)`: every kit matching the current filters (the server rebuilds them from the URL). */
async function exportKitsViewCsv(now: number) {
  try {
    const r = await exportKitsView({ query: window.location.search.replace(/^\?/, ""), now });
    downloadViewCsv(r.csv, "kits-view.csv");
    toast.success(r.truncated ? `Exported the first ${plural(r.count, "kit")} of this view` : `Exported ${plural(r.count, "kit")}`);
  } catch (e) {
    showError(e, { fallbackTitle: "Could not export" });
  }
}

/** Keyed by org: the seen-row cache and the selection never leak across an org switch. */
export function KitsList() {
  const { data: activeOrg } = useActiveOrganization();
  return <KitsListInner key={activeOrg?.id ?? "none"} orgId={activeOrg?.id} />;
}

function downloadCsv(csv: string, filename: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function KitsListInner({ orgId }: { orgId: string | undefined }) {
  const router = useRouter();
  const now = useStableNow();
  const { state, setState } = useListUrlState(KITS_SPEC);
  const canCreate = useCanDo("kit", "create");
  const canUpdate = useCanDo("kit", "update");
  const canCheckIn = useCanDo("warehouse", "check_in");
  const canArchive = useCanDo("kit", "delete");
  const warehouse = useWarehouseWrites();
  const kitWrites = useKitWrites();
  const tags = useOrgTags(orgId);
  const categories = useCategories(orgId);
  const locations = useLocations(orgId);

  const page = useAuthedQuery(api.kitsList.listPage, orgId ? { orgId, ...kitsQueryArgs(state, now) } : "skip");
  const counts = useAuthedQuery(api.kitsList.segmentCounts, orgId ? { orgId, now } : "skip");
  const { data: items, total, isLoading } = usePaginatedTableResult(page as { items: KitSource[]; total: number; totalPages: number } | undefined);

  // Phone pages accumulate: handlers read the row at click time, from every row seen so far.
  const seen = React.useRef(new Map<string, KitSource>());
  React.useEffect(() => {
    for (const k of items) seen.current.set(k.id, k);
  }, [items]);

  const forceReturn = async (ids: string[]) => {
    try {
      const out = ids.filter((id) => seen.current.get(id)?.state?.key === "CHECKED_OUT");
      const r = await warehouse.forceReturnKits(out);
      toast.success(`Force returned ${plural(r.count, "kit")} to available${ids.length > out.length ? ` · ${ids.length - out.length} not out, left as they are` : ""}`);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not force return" });
    }
  };

  /** Clears the reported-missing marker; the toast's Undo is the one exact server call. */
  const markComplete = async (id: string, tag: string) => {
    try {
      const r = await kitWrites.markComplete(id);
      if (!r.changed) return void toast(`${tag} was already complete`);
      announceListWrite({
        title: `Marked ${tag} complete`,
        undoneTitle: `${tag} is reported missing again`,
        performUndo: async () => void (await kitWrites.undoMarkComplete(id, r.auditId)),
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not mark the kit complete" });
    }
  };

  /** Print only: the selected kits as a CSV list (tag, name, state, items, location). */
  const printList = (ids: string[]) => {
    const rows = ids.flatMap((id) => {
      const k = seen.current.get(id);
      return k ? [[k.assetTag, k.name, k.state?.key ?? "", k.itemCount == null ? "" : String(k.itemCount), k.location?.name ?? ""]] : [];
    });
    downloadCsv(toCsv(["Tag", "Name", "State", "Items", "Location"], rows), "kits.csv");
  };

  /** Only a kit the server would retire (Available or Incomplete) is offered Archive; the rest are skipped and named. */
  const retirable = (k: KitSource | undefined) => k?.state?.key === "AVAILABLE" || k?.state?.key === "INCOMPLETE";

  /** Retire each kit through the one guarded write (`kitWrites.archiveNative`); ONE Undo puts back exactly the kits this call retired. */
  const archiveKits = async (ids: string[]) => {
    const changed: { id: string; auditId: string }[] = [];
    const out = await runBulk(ids, {
      name: (id) => seen.current.get(id)?.assetTag ?? id,
      gate: (id) => (retirable(seen.current.get(id)) ? null : seen.current.get(id)?.state?.key === "RETIRED" ? "already retired" : "not available to retire"),
      apply: async (id) => {
        const r = await kitWrites.archive(id);
        changed.push({ id, auditId: r.auditId });
      },
    });
    announceListWrite({
      title: listWriteTitle(`Retired ${plural(out.done.length, "kit")}`, out.skipped),
      undoneTitle: `Put back ${plural(changed.length, "kit")}`,
      performUndo:
        changed.length === 0
          ? undefined
          : async () => {
              const results = await Promise.allSettled(changed.map((c) => kitWrites.undoArchive(c.id, c.auditId)));
              const failed = results.filter((r) => r.status === "rejected").length;
              if (failed > 0) return `${plural(changed.length - failed, "kit")} put back, ${failed} had moved on and ${failed === 1 ? "was" : "were"} left as ${failed === 1 ? "it is" : "they are"}`;
            },
    });
  };

  /** Reinstate is its own write (a kit leaves RETIRED only here); the toast's Undo retires it again, exactly. */
  const reinstate = async (id: string, tag: string) => {
    try {
      const r = await kitWrites.reinstate(id);
      announceListWrite({ title: `${tag} is back on the register (it comes back empty)`, undoneTitle: `Retired ${tag} again`, performUndo: async () => void (await kitWrites.undoReinstate(id, r.auditId)) });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not reinstate the kit" });
    }
  };

  const openNew = () => router.push("/kits?new=1");
  useKeyboardShortcut("n", () => canCreate && openNew());

  const rows = items.map((k) => {
    const row = kitRowOf(
      k,
      buildKitActions(k.assetTag, {
        onOpen: () => router.push(`/kits/${k.id}`),
        onEdit: canUpdate ? () => router.push(`/kits/${k.id}?edit=1`) : undefined,
        job: k.state?.booking?.projectId ? { number: k.state.booking.projectNumber, onOpen: () => router.push(`/projects/${k.state!.booking!.projectId}`) } : undefined,
        onDuplicate: canCreate ? () => router.push(`/kits/${k.id}?copy=1`) : undefined,
        onPrintList: () => printList([k.id]),
        onReinstate: canUpdate && k.state?.key === "RETIRED" ? () => void reinstate(k.id, k.assetTag) : undefined,
        onArchive: canArchive && retirable(k) ? () => void archiveKits([k.id]) : undefined,
        onMarkComplete: canUpdate && k.state?.reportedMissing ? () => void markComplete(k.id, k.assetTag) : undefined,
        onForceReturn: canCheckIn && k.state?.key === "CHECKED_OUT" ? () => void forceReturn([k.id]) : undefined,
      }),
    );
    const complete = completeCell(k.state);
    return {
      ...row,
      cells: {
        ...(complete ? { complete: <TwoLineCell first={<ToneText tone={complete.tone}>{complete.label}</ToneText>} second={complete.second} /> } : {}),
        // The job and the place are free text: one line, ellipsised, full text in the tooltip (never a 3-line cell).
        ...oneLineCells(row, ["onJob", "location"]),
      },
    };
  });
  const photos = React.useMemo(() => new Map(items.map((k) => [k.id, k.media])), [items]);
  const categoryNames = React.useMemo(() => new Map(items.map((k) => [k.id, k.category?.name])), [items]);
  const primary: ListPrimary | undefined = canCreate ? { label: "+ New kit", onSelect: openNew } : undefined;
  // Export this view and Show retired kits are for anyone who reads kits; Columns is merged in by ListPage.
  const pageMenu: ActionMenuSpec = {
    items: [
      { key: "export", label: "Export this view (CSV)", group: "reporting", icon: Download, onSelect: () => void exportKitsViewCsv(now) },
      { key: "retired", label: "Show retired kits", group: "reporting", onSelect: () => setState(withPatch(state, { seg: "retired", page: 1 })) },
    ],
  };

  return (
    <>
    <ListPage
      spec={KITS_SPEC}
      title="Kits"
      titleMenu={gearListSwitchMenu("kits", router.push)}
      subline="Bundles of gear that always travel together"
      noun="kits"
      bulkNoun="kit"
      searchPlaceholder="Search tag, name or description"
      segments={kitSegments(counts as Record<string, number> | undefined)}
      filters={kitFilters((categories ?? []).map((c) => ({ id: c.id, name: c.name })), (locations ?? []).map((l) => ({ id: l.id, name: l.name })), tags)}
      columns={KIT_COLUMNS}
      columnsKey="kits"
      rows={rows}
      total={total}
      loading={isLoading}
      itemHeader={KIT_ITEM_HEADER}
      itemSortKey={KIT_ITEM_SORT_KEY}
      leading={(row) => <ListThumb photo={photos.get(row.id)} category={categoryNames.get(row.id)} alt={row.title} />}
      primary={primary}
      pageMenu={pageMenu}
      bulk={(ids) => {
        const out = ids.filter((id) => seen.current.get(id)?.state?.key === "CHECKED_OUT");
        return buildKitBulkActions({
          onPrintList: () => printList(ids),
          forceReturnCount: out.length,
          onForceReturn: canCheckIn ? () => void forceReturn(ids) : undefined,
          onArchive: canArchive ? () => void archiveKits(ids) : undefined,
        });
      }}
      empty={{ title: "No kits yet", description: "Bundle gear that always travels together. Create your first kit with New kit.", action: primary }}
      toolbarExtra={<UrlSavedViewsMenu tableId="kits" spec={KITS_SPEC} state={state} setState={setState} />}
    />
    {canCreate && <KitSheetHost mode="new" />}
    </>
  );
}
