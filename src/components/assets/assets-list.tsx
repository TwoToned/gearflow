"use client";

import { useFormatters } from "@/components/providers/format-provider";
import type { FormatConfig } from "@/lib/formatters";
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AssetSheet, type AssetSheetState } from "@/components/assets/asset-sheet";
import { useConvex, useConvexAuth } from "convex/react";
import { toast } from "sonner";
import { Download, Printer, ScanLine, Upload } from "lucide-react";

import { api } from "../../../convex/_generated/api";
import { AssetCard } from "@/components/assets/asset-card";
import { BulkLabelsDialog, BulkServiceDialog } from "@/components/assets/assets-bulk-dialogs";
import { PrintLabelDialog } from "@/components/assets/detail/asset-dialogs";
import { CameraScannerDialog } from "@/components/scanner/camera-scanner-dialog";
import { JobLink, OneLineText, ToneText, TwoLineCell } from "@/components/ui/list-cells";
import { BulkAddTagsDialog, BulkEditDialog } from "@/components/assets/bulk-asset-dialogs";
import { CSVImportDialog } from "@/components/assets/csv-import-dialog";
import { MediaThumbnail } from "@/components/media/media-thumbnail";
import { DeleteDialog } from "@/components/ui/delete-dialog";
import { gearListSwitchMenu } from "@/lib/list-views/gear-lists";
import { ListPage } from "@/components/ui/list-page";
import type { ListFilterDef, ListPrimary } from "@/components/ui/list-page-parts";
import { UrlSavedViewsMenu } from "@/components/ui/url-saved-views";
import { StatusWord } from "@/components/ui/status-word";
import { useRetireAssets } from "@/hooks/use-retire-assets";
import { useMemberRoster } from "@/hooks/use-member-roster";
import { ownerText } from "@/lib/asset-owner";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useCategories } from "@/hooks/use-categories";
import { useListUrlState } from "@/hooks/use-list-url-state";
import { useLocations } from "@/hooks/use-locations";
import { useModels } from "@/hooks/use-models";
import { useOrgTags } from "@/hooks/use-org-tags";
import { usePaginatedTableResult } from "@/hooks/use-paginated-table-result";
import { useServerQuery } from "@/hooks/use-server-query";
import { useStableNow } from "@/hooks/use-stable-now";
import { useWarehouseWrites } from "@/hooks/use-warehouse-writes";
import { useActiveOrganization } from "@/lib/auth-client";
import {
  ASSET_ITEM_HEADER,
  ASSET_ITEM_SORT_KEY,
  ASSETS_SPEC,
  ASSET_COLUMNS,
  assetFilters,
  assetRowOf,
  assetSegments,
  assetsQueryArgs,
  conditionTone,
  exportFilename,
  groupOf,
  kindOf,
  rowKindOf,
  modelSecondLine,
  shelfOf,
  nearestDue,
  groupKeyOf,
  type AssetExtras,
  type AssetKind,
  type AssetSource,
} from "@/lib/list-views/assets";
import { withPatch, type ListUrlState } from "@/lib/list-url-state";
import { factText } from "@/lib/primitives/facts";
import { plural } from "@/lib/list-write-toast";
import type { ActionMenuSpec, LineRowData } from "@/lib/primitives/types";
import { buildAssetActions, buildAssetBulkActions } from "@/lib/row-actions/asset";
import { showError } from "@/lib/show-error";
import { useCanDo } from "@/lib/use-permissions";
import { downloadCsv } from "@/lib/download-csv";
import { exportAssetsView, labelsAssetsView } from "@/server/list-export";
import { ModelPrintLabelsDialog } from "@/components/assets/model-print-labels-dialog";
import type { ModelLabel } from "@/lib/model-labels";

const VIEW_STORAGE_KEY = "assets-view-mode";

interface Thumb {
  url?: string | null;
  thumbnailUrl?: string | null;
}

/** Table is the default (D12); a remembered Grid choice is restored once, when the URL names no view. */
function useRememberedView(state: ListUrlState, setState: (s: ListUrlState, m?: "push" | "replace") => void) {
  const latest = React.useRef({ state, setState });
  React.useEffect(() => {
    latest.current = { state, setState };
  });
  React.useEffect(() => {
    try {
      const { state: s, setState: set } = latest.current;
      if (!s.view && window.localStorage.getItem(VIEW_STORAGE_KEY) === "grid") set(withPatch(s, { view: "grid" }), "replace");
    } catch {
      /* storage blocked: stay on Table */
    }
  }, []);
  React.useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, state.view === "grid" ? "grid" : "table");
    } catch {
      /* ignore */
    }
  }, [state.view]);
}

function usePhotos(orgId: string | undefined) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const { data } = useServerQuery({
    queryKey: ["asset-registry-photos", orgId, isAuthenticated],
    queryFn: () => convex.query(api.assets.registryPhotos, { orgId: orgId! }),
    enabled: !!orgId && isAuthenticated,
  });
  return data as { assetPhotos?: Record<string, Thumb>; modelPhotos?: Record<string, Thumb> } | undefined;
}

/** One page of the MIXED table (serial units and bulk lines together), plus the serial-only derived columns for that page. */
function useAssetsPage(orgId: string | undefined, state: ListUrlState, now: number) {
  const page = useAuthedQuery(api.assetsMixed.listPage, orgId ? { orgId, ...assetsQueryArgs(state, now) } : "skip");
  const shaped = page && { items: page.rows, total: page.total, totalPages: page.totalPages };
  const { data, total, isLoading } = usePaginatedTableResult(shaped);
  const items = data as unknown as AssetSource[];
  // Only a serial unit has a next-due / job (`assets.rowExtras`); a bulk line is never asked.
  const serialIds = React.useMemo(() => items.filter((a) => rowKindOf(a) === "serialized").map((a) => a.id), [items]);
  const extras = useAuthedQuery(api.assets.rowExtras, orgId && serialIds.length > 0 ? { orgId, ids: serialIds } : "skip") as
    | Record<string, AssetExtras>
    | undefined;
  return { items, total, isLoading, extras, counts: page?.segmentCounts as Record<string, number> | undefined };
}

type Dialog = { kind: "edit" | "tags" | "force" | "retire" | "labels" | "service"; ids: string[] } | null;

interface Perms {
  update: boolean;
  create: boolean;
  checkIn: boolean;
  maint: boolean;
}

/** `Export this view (CSV)`: every unit matching the current filters (the server rebuilds them from the URL), not the page on screen. */
async function exportThisView(kind: AssetKind | undefined, now: number) {
  try {
    const r = await exportAssetsView({ query: window.location.search.replace(/^\?/, ""), now });
    downloadCsv(r.csv, exportFilename(kind));
    toast.success(r.truncated ? `Exported the first ${plural(r.count, "asset")} of this view` : `Exported ${plural(r.count, "asset")}`);
  } catch (e) {
    showError(e, { fallbackTitle: "Could not export" });
  }
}

interface MenuHandlers {
  openImport: () => void;
  push: (href: string) => void;
  printLabels: () => void;
  showRetired: () => void;
}

/** Sibling lists, the view export and labels (everyone who can read), then the CSV import (`asset:create`). Columns is merged in by ListPage. */
function assetsPageMenu(kind: AssetKind | undefined, perms: Perms, h: MenuHandlers, now: number): ActionMenuSpec {
  return {
    items: [
      { key: "models", label: "Models", group: "edit", onSelect: () => h.push("/assets/models") },
      { key: "kits", label: "Kits", group: "edit", onSelect: () => h.push("/kits") },
      { key: "locations", label: "Locations", group: "edit", onSelect: () => h.push("/locations") },
      ...(perms.create ? [{ key: "import", label: "Import CSV…", group: "organise" as const, icon: Upload, onSelect: h.openImport }] : []),
      { key: "export", label: "Export this view (CSV)", group: "reporting", icon: Download, onSelect: () => void exportThisView(kind, now) },
      { key: "labels", label: "Print labels for this view", group: "reporting", icon: Printer, onSelect: h.printLabels },
      { key: "retired", label: "Show retired", group: "reporting", onSelect: h.showRetired },
    ],
  };
}

/** Retires the rows through the shared closure (`useRetireAssets`): each write audited, ONE exact Undo for the selection. Each row routes to its own kind's write. */
function useRetire(seen: React.MutableRefObject<Map<string, AssetSource>>) {
  const { retireMany: retire, reinstateMany: reinstate } = useRetireAssets();
  const toRows = (ids: string[]) =>
    ids.map((id) => {
      const a = seen.current.get(id);
      return { id, tag: a?.assetTag ?? id, kind: a ? rowKindOf(a) : ("serialized" as const), status: a?.status };
    });
  async function retireMany(ids: string[]) {
    await retire(toRows(ids));
  }
  async function reinstateIds(ids: string[]) {
    await reinstate(toRows(ids));
  }
  return { retireMany, reinstateIds };
}

interface RowHandlers {
  perms: Perms;
  push: (href: string) => void;
  retireMany: (ids: string[]) => Promise<void>;
  reinstateIds: (ids: string[]) => Promise<void>;
  setLabelFor: (l: { tag: string; name: string }) => void;
  setDialog: (d: Dialog) => void;
}

/** The row's ⋯, routed by the row's OWN kind: href, Edit target and Retire all differ for a bulk stock line. */
function assetMenu(a: AssetSource, job: AssetExtras["job"], h: RowHandlers): ActionMenuSpec {
  const kind = rowKindOf(a);
  const href = kind === "bulk" ? `/assets/registry/${a.id}?type=bulk` : `/assets/registry/${a.id}`;
  // Move / Schedule service are the unit page's own dialogs: `?do=` opens them there (one dialog host, no second copy).
  const toUnit = (dialogKey: string) => () => h.push(`/assets/registry/${a.id}?do=${dialogKey}`);
  const { perms } = h;
  return buildAssetActions(
    { id: a.id, title: a.assetTag, kind, status: a.status },
    {
      onOpen: () => h.push(href),
      // Edit is a sheet over the record: the unit's own page, or its model's page for bulk stock (D31, D62).
      onEdit: perms.update ? () => h.push(kind === "serialized" ? `/assets/registry/${a.id}?edit=1` : `/assets/models/${a.modelId}?tab=assets&edit-asset=${a.id}`) : undefined,
      job: job ? { number: job.number, onOpen: () => h.push(`/projects/${job.id}`) } : undefined,
      onMove: perms.update ? toUnit("move") : undefined,
      onScheduleService: perms.maint ? toUnit("service") : undefined,
      onPrintLabel: () => h.setLabelFor({ tag: a.assetTag, name: a.customName || a.model?.name || a.assetTag }),
      onDuplicate: perms.create ? () => h.push(`/assets/registry?new=serialized&modelId=${a.modelId}`) : undefined,
      onForceReturn: perms.checkIn ? () => h.setDialog({ kind: "force", ids: [a.id] }) : undefined,
      onRetire: perms.update ? () => void h.retireMany([a.id]) : undefined,
      onReinstate: perms.update ? () => void h.reinstateIds([a.id]) : undefined,
    },
  );
}

export function AssetsList() {
  const { data: activeOrg } = useActiveOrganization();
  // Keyed by org: switching org remounts, so the seen-row cache and the selection never leak across orgs.
  return <AssetsListInner key={activeOrg?.id ?? "none"} orgId={activeOrg?.id} />;
}

function AssetsListInner({ orgId }: { orgId: string | undefined }) {
  const { config } = useFormatters();
  const router = useRouter();
  const searchParams = useSearchParams();
  const opening = React.useRef(false);
  const now = useStableNow();
  const { state, setState } = useListUrlState(ASSETS_SPEC);
  useRememberedView(state, setState);
  const kind = kindOf(state);
  const grid = state.view === "grid";
  const perms: Perms = {
    update: useCanDo("asset", "update"),
    create: useCanDo("asset", "create"),
    checkIn: useCanDo("warehouse", "check_in"),
    maint: useCanDo("maintenance", "create"),
  };

  const { items, total, isLoading, extras, counts } = useAssetsPage(orgId, state, now);
  const photos = usePhotos(orgId);
  const seen = React.useRef(new Map<string, AssetSource>());
  React.useEffect(() => {
    for (const a of items) seen.current.set(a.id, a);
  }, [items]);

  const [dialog, setDialog] = React.useState<Dialog>(null);
  const [importOpen, setImportOpen] = React.useState(false);
  const [modelSearch, setModelSearch] = React.useState("");
  const { retireMany, reinstateIds } = useRetire(seen);
  const lookups = useLookups(orgId);
  const [labelFor, setLabelFor] = React.useState<{ tag: string; name: string } | null>(null);
  const [scanOpen, setScanOpen] = React.useState(false);
  const [viewLabels, setViewLabels] = React.useState<ModelLabel[] | null>(null);
  const group = groupOf(state);
  const { nameOf } = useMemberRoster(orgId);

  const rowHandlers: RowHandlers = { perms, push: router.push, retireMany, reinstateIds, setLabelFor, setDialog };
  const rows = items.map((a) => {
    const extra = { ...extras?.[a.id], owner: ownerText(a, nameOf) };
    const row = assetRowOf(a, rowKindOf(a), extra, assetMenu(a, extra.job, rowHandlers), now, config);
    return { ...row, cells: registryCells(row, a, extra, now, config) };
  });
  const groupKeys = new Map(items.map((a) => [a.id, groupKeyOf(a, group)]));

  // Create is a sheet over this list: `?new=serialized|bulk` (+ `modelId`), also what `/assets/registry/new` redirects to.
  const goNew = () => router.push(`/assets/registry?new=${kind}`);
  const newParam = searchParams.get("new");
  const sheet: AssetSheetState | null =
    perms.create && (newParam === "serialized" || newParam === "bulk")
      ? { mode: "create", kind: newParam, defaults: { modelId: searchParams.get("modelId") ?? undefined, assetTag: searchParams.get("tag") ?? undefined } }
      : null;
  const primary: ListPrimary | undefined = perms.create ? { label: kind === "bulk" ? "+ New bulk asset" : "+ New asset", onSelect: goNew } : undefined;
  // Desktop: the scan wedge types into Search, so focus it; a phone opens the camera (a decoded tag becomes the search).
  const scan = {
    label: "Scan to find",
    icon: ScanLine,
    onSelect: () => (window.matchMedia("(min-width: 860px)").matches ? document.querySelector<HTMLInputElement>('input[type="search"][aria-label="Search"]')?.focus() : setScanOpen(true)),
  };
  const menuHandlers: MenuHandlers = {
    openImport: () => setImportOpen(true),
    push: router.push,
    printLabels: () => void openViewLabels(now, setViewLabels),
    showRetired: () => setState(withPatch(state, { seg: "retired", page: 1 })),
  };
  const filters: ListFilterDef[] = assetFilters(kind, { ...lookups, modelSearch: { value: modelSearch, onChange: setModelSearch } });

  return (
    <>
      <ListPage
        spec={ASSETS_SPEC}
        title="Assets"
        titleMenu={gearListSwitchMenu("assets", router.push)}
        subline="Every unit you own, tagged and tracked"
        noun="assets"
        bulkNoun="asset"
        searchPlaceholder="Search tag, serial, model or location"
        segments={assetSegments(kind, counts)}
        segmentEmpty={ASSET_SEGMENT_EMPTY}
        secondary={scan}
        grouping={group && !grid ? { key: (r) => groupKeys.get(r.id) ?? "None", title: (k) => k } : undefined}
        cardView={{
          view: "grid",
          card: (row, select) => <AssetCard row={row} photo={photoFor(row, items, photos)} selected={select.selected} onToggle={select.toggle} />,
        }}
        filters={filters}
        views={[
          { key: "table", label: "Table" },
          { key: "grid", label: "Grid" },
        ]}
        columns={ASSET_COLUMNS}
        columnsKey="assets"
        rows={rows}
        total={total}
        loading={isLoading}
        itemHeader={ASSET_ITEM_HEADER}
        itemSortKey={ASSET_ITEM_SORT_KEY}
        leading={(row) => <RowThumb row={row} items={items} photos={photos} />}
        primary={primary}
        pageMenu={assetsPageMenu(kind, perms, menuHandlers, now)}
        bulk={(ids) => assetsBulk(ids, perms, seen, setDialog)}
        empty={{
          title: "No assets yet",
          description: "Every piece of gear your organisation owns, tracked individually.",
          action: primary,
        }}
        toolbarExtra={<AssetsSavedViews state={state} setState={setState} />}
      />
      <ModelPrintLabelsDialog open={viewLabels !== null} onOpenChange={(o) => !o && setViewLabels(null)} modelName="this view" labels={viewLabels ?? []} />
      <PrintLabelDialog open={!!labelFor} onOpenChange={(o) => !o && setLabelFor(null)} tag={labelFor?.tag ?? ""} name={labelFor?.name ?? ""} />
      <CameraScannerDialog
        open={scanOpen}
        onOpenChange={setScanOpen}
        title="Scan a tag to find it"
        onScan={(value) => {
          setScanOpen(false);
          setState(withPatch(state, { q: value, page: 1 }));
        }}
      />
      <AssetsDialogs
        orgId={orgId}
        dialog={dialog}
        setDialog={setDialog}
        locations={lookups.locationRows}
        importOpen={importOpen}
        setImportOpen={setImportOpen}
        retireMany={retireMany}
        seen={seen}
      />
      <AssetSheet
        state={sheet}
        onClose={() => { if (!opening.current) router.replace("/assets/registry"); opening.current = false; }}
        // `Create asset` opens the new unit (every check reads `not checked` there); `Save and add another` stays.
        onSaved={(r) => { if (!r.again && r.kind === "serialized") { opening.current = true; router.push(`/assets/registry/${r.id}`); } }}
        onImportCsv={() => { router.replace("/assets/registry"); setImportOpen(true); }}
      />
    </>
  );
}

/** Filter keys the pre-URL registry stored, renamed for the URL. */
const LEGACY_ASSET_FILTER_KEYS = { locationId: "loc", categoryId: "cat", tags: "tag" } as const;

function AssetsSavedViews({ state, setState }: { state: ListUrlState; setState: (s: ListUrlState) => void }) {
  return <UrlSavedViewsMenu tableId="assets" spec={ASSETS_SPEC} state={state} setState={setState} aliases={LEGACY_ASSET_FILTER_KEYS} />;
}

function useLookups(orgId: string | undefined) {
  const locationDocs = useLocations(orgId);
  const categoryDocs = useCategories(orgId);
  const modelDocs = useModels(orgId);
  const tags = useOrgTags(orgId);
  return React.useMemo(() => {
    const list = locationDocs ?? [];
    const nameById = new Map(list.map((l) => [l.id, l.name]));
    const locationRows = list.map((l) => ({
      id: l.id,
      name: l.name,
      type: l.type ?? "",
      parent: l.parentId ? { name: nameById.get(l.parentId) ?? "" } : null,
    }));
    return {
      locationRows,
      locations: locationRows.map((l) => ({ id: l.id, name: l.parent ? `${l.parent.name} > ${l.name}` : l.name })),
      categories: (categoryDocs ?? []).map((c) => ({ id: c.id, name: c.name })),
      models: (modelDocs ?? []).map((m) => ({ id: m.id, name: m.name })),
      tags,
    };
  }, [locationDocs, categoryDocs, modelDocs, tags]);
}

/** The empty sentences for the exception segments (§9b.2). */
const ASSET_SEGMENT_EMPTY: Record<string, { title: string; description?: string }> = {
  attention: { title: "Nothing needs attention", description: "No missing gear, nothing overdue, nothing in poor condition." },
  due: { title: "Nothing is due for test and tag" },
  maintenance: { title: "Nothing is in maintenance" },
};

function photoFor(row: LineRowData, items: AssetSource[], photos: ReturnType<typeof usePhotos>): Thumb | undefined {
  const a = items.find((i) => i.id === row.id);
  return photos?.assetPhotos?.[row.id] ?? (a ? photos?.modelPhotos?.[a.modelId] : undefined);
}

/** The Next due word (nearer of T&T / Service, toned) and the Location cell's shelf line. */
function dueAndShelfCells(row: LineRowData, a: AssetSource, extra: AssetExtras | undefined, now: number, config: FormatConfig): Record<string, React.ReactNode> {
  const cells: Record<string, React.ReactNode> = {};
  const due = extra ? nearestDue(extra, now, config) : undefined;
  if (due) cells.nextDue = <ToneText tone={due.tone}>{due.label}</ToneText>;
  // A unit on a shelf prints the enclosing place, with the shelf itself as the second line.
  const shelf = shelfOf(a);
  // One line each, ellipsised (`Hurstville Entertainment Ce…`), the full place in the tooltip: never a 3-line cell.
  if (row.facts.location) {
    const place = factText(row.facts.location);
    cells.location = shelf
      ? <TwoLineCell first={place} second={shelf} max="max-w-[12rem]" title={`${place} · ${shelf}`} />
      : <OneLineText text={place} />;
  }
  return cells;
}

/** Desktop cell bodies the plain facts cannot print: bold model + category line, tone words, a job link. */
function registryCells(row: LineRowData, a: AssetSource, extra: AssetExtras | undefined, now: number, config: FormatConfig): Record<string, React.ReactNode> {
  const cells: Record<string, React.ReactNode> = { status: row.status && <StatusWord status={row.status} /> };
  if (row.facts.model) cells.model = <TwoLineCell strong first={factText(row.facts.model)} second={modelSecondLine(a)} />;
  const tone = conditionTone(a.condition);
  if (row.facts.condition && tone !== "neutral") {
    cells.condition = <StatusWord status={{ label: factText(row.facts.condition), intent: tone }} />;
  }
  Object.assign(cells, dueAndShelfCells(row, a, extra, now, config));
  if (extra?.job) cells.onJob = <JobLink id={extra.job.id} number={extra.job.number} name={extra.job.name} />;
  return cells;
}

function RowThumb({ row, items, photos }: { row: LineRowData; items: AssetSource[]; photos: ReturnType<typeof usePhotos> }) {
  const thumb = photoFor(row, items, photos);
  if (thumb?.thumbnailUrl || thumb?.url) return <MediaThumbnail url={thumb.url} thumbnailUrl={thumb.thumbnailUrl} alt={row.title} size={32} />;
  return <InitialTile category={items.find((i) => i.id === row.id)?.model?.category?.name} />;
}

/**
 * A row with no photo prints a quiet tile with its category's first two letters (the prototype's `.thumb`), never a
 * "missing image" glyph on every row. No category = an empty tile, so the tag column still lines up.
 */
function InitialTile({ category }: { category?: string | null }) {
  const initials = category?.trim().slice(0, 2).toUpperCase() ?? "";
  return (
    <span
      aria-hidden="true"
      data-testid="asset-initial-tile"
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-[7px] border border-line bg-paper-2 font-mono text-[9px] font-bold tracking-[0.02em] text-muted"
    >
      {initials}
    </span>
  );
}

/**
 * Bulk verbs: each reuses an existing dialog or mutation. The unit verbs (Edit, Move, tags, Service, labels, Force
 * return) apply to the serial units in the selection; Retire routes each selected row to its own kind's write.
 */
function assetsBulk(
  ids: string[],
  perms: Perms,
  seen: React.MutableRefObject<Map<string, AssetSource>>,
  setDialog: (d: Dialog) => void,
) {
  const serialIds = ids.filter((id) => rowKindOf(seen.current.get(id) ?? { kind: "serialized" }) === "serialized");
  if (serialIds.length === 0) return buildAssetBulkActions({ onRetire: perms.update ? () => setDialog({ kind: "retire", ids }) : undefined });
  const deployed = serialIds.filter((id) => ["CHECKED_OUT", "RESERVED"].includes(seen.current.get(id)?.status ?? ""));
  // The unit dialogs act on the serial units only; Retire alone takes the whole selection (each row to its own write).
  const open = (k: NonNullable<Dialog>["kind"], list = serialIds) => () => setDialog({ kind: k, ids: list });
  return buildAssetBulkActions({
    onEdit: perms.update ? open("edit") : undefined,
    onMove: perms.update ? open("edit") : undefined,
    onAddTag: perms.update ? open("tags") : undefined,
    onScheduleService: perms.maint ? open("service") : undefined,
    // Browser print is a desktop job: the phone has no label sheet.
    onPrintLabels: window.matchMedia("(min-width: 860px)").matches ? open("labels") : undefined,
    forceReturnCount: deployed.length,
    onForceReturn: perms.checkIn ? open("force", deployed) : undefined,
    onRetire: perms.update ? open("retire", ids) : undefined,
  });
}

/** `Print labels for this view`: the server walks the view (a capped sheet) and the labels dialog prints it. */
async function openViewLabels(now: number, set: (l: ModelLabel[]) => void) {
  try {
    const r = await labelsAssetsView({ query: window.location.search.replace(/^\?/, ""), now });
    if (r.truncated) toast.message(`Showing the first ${r.labels.length} labels of this view`);
    set(r.labels);
  } catch (e) {
    showError(e, { fallbackTitle: "Could not load the labels" });
  }
}

function AssetsDialogs({
  orgId,
  dialog,
  setDialog,
  locations,
  importOpen,
  setImportOpen,
  retireMany,
  seen,
}: {
  seen: React.MutableRefObject<Map<string, AssetSource>>;
  orgId: string | undefined;
  dialog: Dialog;
  setDialog: (d: Dialog) => void;
  locations: Array<{ id: string; name: string; type: string; parent?: { name: string } | null }>;
  importOpen: boolean;
  setImportOpen: (o: boolean) => void;
  retireMany: (ids: string[]) => Promise<void>;
}) {
  const warehouse = useWarehouseWrites();
  const ids = React.useMemo(() => new Set(dialog?.ids ?? []), [dialog]);
  const close = () => setDialog(null);
  const forceReturn = async () => {
    const list = dialog?.ids ?? [];
    close();
    try {
      const r = await warehouse.bulkForceReturnAssets(list);
      toast.success(`Force returned ${plural(r.count, "asset")} to available`);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not force return" });
    }
  };
  return (
    <>
      <BulkEditDialog open={dialog?.kind === "edit"} onOpenChange={(o) => !o && close()} selectedIds={ids} locations={locations} onSuccess={close} />
      <BulkAddTagsDialog open={dialog?.kind === "tags"} onOpenChange={(o) => !o && close()} selectedIds={ids} orgId={orgId} onSuccess={close} />
      <CSVImportDialog type="assets" open={importOpen} onOpenChange={setImportOpen} />
      <DeleteDialog
        open={dialog?.kind === "force"}
        onOpenChange={(o) => !o && close()}
        title={`Force return ${plural(ids.size, "asset")}?`}
        description="Job assignments are marked returned and statuses reset. Each asset returns to its home location. Use when scanning isn't possible."
        confirmLabel={`Force return ${ids.size}`}
        onConfirm={() => void forceReturn()}
        pending={false}
      />
      <BulkLabelsDialog ids={dialog?.kind === "labels" ? dialog.ids : null} seen={seen} onClose={close} />
      <BulkServiceDialog ids={dialog?.kind === "service" ? dialog.ids : null} onClose={close} />
      {dialog?.kind === "retire" && <RetireRun ids={dialog.ids} retireMany={retireMany} done={close} />}
    </>
  );
}

/** The bulk Retire's confirm is the ActionMenu's own; this just runs it once on mount. */
function RetireRun({ ids, retireMany, done }: { ids: string[]; retireMany: (ids: string[]) => Promise<void>; done: () => void }) {
  React.useEffect(() => {
    void retireMany(ids).finally(done);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per opened batch
  }, []);
  return null;
}
