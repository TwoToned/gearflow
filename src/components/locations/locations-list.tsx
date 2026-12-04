"use client";

import { useFormatters } from "@/components/providers/format-provider";
import * as React from "react";
import { useRouter } from "next/navigation";

import { api } from "../../../convex/_generated/api";
import { BinLabelsDialog, type BinLabel } from "@/components/locations/bin-labels-dialog";
import { MoveContentsDialog, moveTitle, type MoveSource } from "@/components/locations/move-contents-dialog";
import { gearListSwitchMenu } from "@/lib/list-views/gear-lists";
import { ListPage } from "@/components/ui/list-page";
import type { ListPrimary } from "@/components/ui/list-page-parts";
import { UrlSavedViewsMenu } from "@/components/ui/url-saved-views";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useKeyboardShortcut } from "@/hooks/use-keyboard-shortcut";
import { useListUrlState } from "@/hooks/use-list-url-state";
import { useLocationWrites } from "@/hooks/use-location-writes";
import { useLocations } from "@/hooks/use-locations";
import { useOrgTags } from "@/hooks/use-org-tags";
import { usePaginatedTableResult } from "@/hooks/use-paginated-table-result";
import { useActiveOrganization } from "@/lib/auth-client";
import { Download, Printer } from "lucide-react";
import { FillBar } from "@/components/ui/list-cells";
import { useStableNow } from "@/hooks/use-stable-now";
import { downloadCsv } from "@/lib/download-csv";
import { exportLocationsView, labelsLocationsView } from "@/server/list-export-gear";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import {
  LOCATIONS_SPEC,
  LOCATION_COLUMNS,
  LOCATION_ITEM_HEADER,
  LOCATION_ITEM_SORT_KEY,
  locationFilters,
  locationRowOf,
  locationSegments,
  locationsQueryArgs,
  type LocationSource,
} from "@/lib/list-views/locations";
import { announceListWrite, plural } from "@/lib/list-write-toast";
import { LocationSheetHost } from "@/components/locations/location-sheet-host";
import { buildLocationActions, buildLocationBulkActions } from "@/lib/row-actions/location";
import { showError } from "@/lib/show-error";
import { useCanDo } from "@/lib/use-permissions";
import { toast } from "sonner";

/** The Parent word offers every place that has something inside it. */
function parentOptions(list: Array<{ id: string; name: string; parentId?: string | null }> | undefined): { id: string; name: string }[] {
  const all = list ?? [];
  const ids = new Set(all.flatMap((l) => (l.parentId ? [l.parentId] : [])));
  return all.filter((l) => ids.has(l.id)).map((l) => ({ id: l.id, name: l.name }));
}

/** The page ⋯: `Print bin labels for this view` (the same sheet the row and bulk verbs open) and `Export this view (CSV)`, both server walks of the view in the URL. */
function locationsPageMenu(o: { canLabels: boolean; now: number; setLabels: (l: BinLabel[]) => void }): ActionMenuSpec {
  const input = () => ({ query: window.location.search.replace(/^\?/, ""), now: o.now });
  const exportThisView = async () => {
    try {
      const r = await exportLocationsView(input());
      downloadCsv(r.csv, "locations-view.csv");
      toast.success(r.truncated ? `Exported the first ${plural(r.count, "location")} of this view` : `Exported ${plural(r.count, "location")}`);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not export" });
    }
  };
  const printViewLabels = async () => {
    try {
      const r = await labelsLocationsView(input());
      if (r.truncated) toast.message(`Showing the first ${r.labels.length} labels of this view`);
      o.setLabels(r.labels);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not load the labels" });
    }
  };
  return {
    items: [
      ...(o.canLabels ? [{ key: "labels", label: "Print bin labels for this view", group: "reporting" as const, icon: Printer, onSelect: () => void printViewLabels() }] : []),
      { key: "export", label: "Export this view (CSV)", group: "reporting", icon: Download, onSelect: () => void exportThisView() },
    ],
  };
}

/** Keyed by org: the seen-row cache and the selection never leak across an org switch. */
export function LocationsList() {
  const { data: activeOrg } = useActiveOrganization();
  return <LocationsListInner key={activeOrg?.id ?? "none"} orgId={activeOrg?.id} />;
}

function LocationsListInner({ orgId }: { orgId: string | undefined }) {
  const { config } = useFormatters();
  const router = useRouter();
  const now = useStableNow();
  const { state, setState } = useListUrlState(LOCATIONS_SPEC);
  const canCreate = useCanDo("location", "create");
  const canUpdate = useCanDo("location", "update");
  const canDelete = useCanDo("location", "delete");
  const canAsset = useCanDo("asset", "update");
  const canBulk = useCanDo("bulkAsset", "update");
  const canKit = useCanDo("kit", "update");
  // Moving contents writes assets, bulk lines and kits as well as locations: all four are needed.
  const canMove = canUpdate && canAsset && canBulk && canKit;
  const writes = useLocationWrites();
  const tags = useOrgTags(orgId);
  const allLocations = useLocations(orgId);

  const page = useAuthedQuery(api.locationsList.listPage, orgId ? { orgId, ...locationsQueryArgs(state) } : "skip");
  const counts = useAuthedQuery(api.locationsList.segmentCounts, orgId ? { orgId } : "skip");
  const { data: items, total, isLoading } = usePaginatedTableResult(page as { items: LocationSource[]; total: number; totalPages: number } | undefined);

  // Phone pages accumulate: handlers read the row at click time, from every row seen so far.
  const seen = React.useRef(new Map<string, LocationSource>());
  React.useEffect(() => {
    for (const l of items) seen.current.set(l.id, l);
  }, [items]);

  const [moveFrom, setMoveFrom] = React.useState<MoveSource[] | null>(null);
  const [labels, setLabels] = React.useState<BinLabel[] | null>(null);
  const sourcesFor = (ids: string[]): MoveSource[] => ids.flatMap((id) => (seen.current.get(id) ? [{ id, name: seen.current.get(id)!.name, stored: seen.current.get(id)!.stored }] : []));
  const labelsFor = (ids: string[]): BinLabel[] => ids.flatMap((id) => (seen.current.get(id) ? [{ id, name: seen.current.get(id)!.name, printed: seen.current.get(id)!.labelState === "printed" }] : []));

  const openNew = () => router.push("/locations?new=1");
  useKeyboardShortcut("n", () => canCreate && openNew());

  /** ONE guarded Undo closure per move (`announceListWrite`); the server leaves any row that moved on since. */
  const move = async (toId: string) => {
    const fromIds = (moveFrom ?? []).map((s) => s.id);
    const toName = allLocations?.find((l) => l.id === toId)?.name ?? "the new location";
    try {
      const r = await writes.moveContents(fromIds, toId);
      announceListWrite({
        title: moveTitle(r.moved, toName, r.skipped),
        undoneTitle: "Moved back",
        performUndo: async () => {
          const u = await writes.undoMoveContents(r.auditId);
          return u.left > 0 ? `Put back ${plural(u.restored, "item")} · ${u.left} had moved on and stay where they are` : undefined;
        },
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not move the contents" });
      throw e;
    }
  };

  const remove = async (id: string, name: string) => {
    try {
      await writes.remove(id);
      toast.success(`Deleted ${name}`);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not delete the location" });
    }
  };

  const rows = items.map((l) => {
    const row = locationRowOf(
      l,
      buildLocationActions({
        title: l.name,
        onOpen: () => router.push(`/locations/${l.id}`),
        onEdit: canUpdate ? () => router.push(`/locations/${l.id}?edit=1`) : undefined,
        onMoveContents: canMove ? () => setMoveFrom(sourcesFor([l.id])) : undefined,
        onPrintLabel: canUpdate ? () => setLabels(labelsFor([l.id])) : undefined,
        onDelete: canDelete ? () => void remove(l.id, l.name) : undefined,
      }),
      now,
      config,
    );
    // The capacity cell is a bar on desktop; the phone folds the row's `412 / 600 · 69%` text fact.
    return { ...row, cells: { capacity: <FillBar used={l.stored} capacity={l.capacity} /> } };
  });

  const pageMenu = locationsPageMenu({ canLabels: canUpdate, now, setLabels });
  const parents = parentOptions(allLocations);
  const primary: ListPrimary | undefined = canCreate ? { label: "+ New location", onSelect: openNew } : undefined;

  return (
    <>
      <ListPage
        spec={LOCATIONS_SPEC}
        title="Locations"
        titleMenu={gearListSwitchMenu("locations", router.push)}
        subline="Warehouses, vehicles, venues and the bins inside them"
        noun="locations"
        bulkNoun="location"
        searchPlaceholder="Search name or address"
        segments={locationSegments(counts as Record<string, number> | undefined)}
        filters={locationFilters(tags, parents)}
        columns={LOCATION_COLUMNS}
        columnsKey="locations"
        rows={rows}
        total={total}
        loading={isLoading}
        itemHeader={LOCATION_ITEM_HEADER}
        itemSortKey={LOCATION_ITEM_SORT_KEY}
        primary={primary}
        pageMenu={pageMenu}
        bulk={(ids) =>
          buildLocationBulkActions({
            onMoveContents: canMove ? () => setMoveFrom(sourcesFor(ids)) : undefined,
            onPrintLabels: canUpdate ? () => setLabels(labelsFor(ids)) : undefined,
          })
        }
        empty={{ title: "No locations yet", description: "Warehouses, vehicles, venues and the bins inside them.", action: primary }}
        toolbarExtra={<UrlSavedViewsMenu tableId="locations" spec={LOCATIONS_SPEC} state={state} setState={setState} />}
      />
      {canCreate && <LocationSheetHost mode="new" />}
      <MoveContentsDialog
        sources={moveFrom}
        destinations={(allLocations ?? []).map((l) => ({ id: l.id, name: l.name }))}
        onClose={() => setMoveFrom(null)}
        onMove={move}
      />
      <BinLabelsDialog
        labels={labels}
        origin={typeof window === "undefined" ? "" : window.location.origin}
        onClose={() => setLabels(null)}
        onPrinted={async (ids) => {
          if (ids.length === 0) return;
          try {
            await writes.setLabelsPrinted(ids);
            toast.success(`Printed ${plural(ids.length, "bin label")}`);
          } catch (e) {
            showError(e, { fallbackTitle: "Could not record the print" });
          }
        }}
      />
    </>
  );
}
