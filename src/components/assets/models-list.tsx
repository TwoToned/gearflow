"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Download, DollarSign, Upload } from "lucide-react";

import { api } from "../../../convex/_generated/api";
import { BulkAssignChecksDialog, BulkRateUpdateDialog } from "@/components/assets/model-bulk-dialogs";
import { CSVImportDialog } from "@/components/assets/csv-import-dialog";
import { ListThumb } from "@/components/media/list-thumb";
import { gearListSwitchMenu } from "@/lib/list-views/gear-lists";
import { ListPage } from "@/components/ui/list-page";
import type { ListPrimary } from "@/components/ui/list-page-parts";
import { UrlSavedViewsMenu } from "@/components/ui/url-saved-views";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useCategoriesWithParent } from "@/hooks/use-categories";
import { useKeyboardShortcut } from "@/hooks/use-keyboard-shortcut";
import { useListUrlState } from "@/hooks/use-list-url-state";
import { useModelVerbs } from "@/hooks/use-model-verbs";
import { ToneText } from "@/components/ui/list-cells";
import { factText } from "@/lib/primitives/facts";
import { useOrgTags } from "@/hooks/use-org-tags";
import { usePaginatedTableResult } from "@/hooks/use-paginated-table-result";
import { useStableNow } from "@/hooks/use-stable-now";
import { useActiveOrganization } from "@/lib/auth-client";
import {
  MODELS_SPEC,
  MODEL_COLUMNS,
  MODEL_ITEM_HEADER,
  MODEL_ITEM_SORT_KEY,
  isOutOfStock,
  modelFilters,
  modelRowOf,
  modelSegments,
  modelsQueryArgs,
  roiLabel,
  type ModelSource,
} from "@/lib/list-views/models";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { buildModelActions, buildModelBulkActions } from "@/lib/row-actions/model";
import { showError } from "@/lib/show-error";
import { useCanDo } from "@/lib/use-permissions";
import { exportModelsCSV } from "@/server/csv";
import { exportModelsView } from "@/server/list-export-gear";
import { downloadCsv } from "@/lib/download-csv";
import { plural } from "@/lib/list-write-toast";
import { toast } from "sonner";

type Dialog = "import" | "rates-import" | "edit-rates" | "assign-checks" | null;

async function exportModels() {
  try {
    downloadCsv(await exportModelsCSV(), "models.csv");
  } catch (e) {
    showError(e, { fallbackTitle: "Could not export" });
  }
}

/** `Export this view (CSV)`: every model matching the current filters (the server rebuilds them from the URL), not the page on screen. */
async function exportThisView(now: number) {
  try {
    const r = await exportModelsView({ query: window.location.search.replace(/^\?/, ""), now });
    downloadCsv(r.csv, "models-view.csv");
    toast.success(r.truncated ? `Exported the first ${plural(r.count, "model")} of this view` : `Exported ${plural(r.count, "model")}`);
  } catch (e) {
    showError(e, { fallbackTitle: "Could not export" });
  }
}

/**
 * The page ⋯: Categories is a link anyone who reads models may follow; `Export this view` is for every reader; the
 * whole-registry CSV and the imports need model:create (rate import: model:update). Columns is merged in by ListPage.
 */
function modelsPageMenu(o: { canCreate: boolean; canUpdate: boolean; push: (href: string) => void; now: number; setDialog: (d: Dialog) => void }): ActionMenuSpec {
  const categoriesLink = { key: "categories", label: "Categories", group: "edit" as const, onSelect: () => o.push("/assets/categories") };
  const viewExport = { key: "export-view", label: "Export this view (CSV)", group: "reporting" as const, icon: Download, onSelect: () => void exportThisView(o.now) };
  if (!o.canCreate) return { items: [categoriesLink, viewExport] };
  return {
    items: [
      categoriesLink,
      viewExport,
      { key: "export", label: "Export all models (CSV)", group: "reporting", icon: Download, onSelect: () => void exportModels() },
      { key: "import", label: "Import CSV", group: "organise", icon: Upload, onSelect: () => o.setDialog("import") },
      ...(o.canUpdate ? [{ key: "import-rates", label: "Import rates…", group: "organise" as const, icon: DollarSign, onSelect: () => o.setDialog("rates-import") }] : []),
    ],
  };
}

type RoiRows = Record<string, { roiPct: number | null; truncated: boolean }>;

/** The ROI column asks for its figures only once it is on screen: its cells call `want` when they mount. */
const RoiContext = React.createContext<{ rows: RoiRows | undefined; want: () => void }>({ rows: undefined, want: () => {} });

function RoiCell({ id }: { id: string }) {
  const { rows, want } = React.useContext(RoiContext);
  React.useEffect(want, [want]);
  return <span className="t-mono">{roiLabel(rows?.[id])}</span>;
}

/** Keyed by org: switching org remounts, so the selection and the bulk-dialog ids never leak across orgs. */
export function ModelsList() {
  const { data: activeOrg } = useActiveOrganization();
  return <ModelsListInner key={activeOrg?.id ?? "none"} orgId={activeOrg?.id} />;
}

function ModelsListInner({ orgId }: { orgId: string | undefined }) {
  const router = useRouter();
  const now = useStableNow();
  const { state, setState } = useListUrlState(MODELS_SPEC);
  const canCreate = useCanDo("model", "create");
  const canUpdate = useCanDo("model", "update");
  const canChecks = useCanDo("checkItem", "update");
  const canArchive = useCanDo("model", "delete");

  const page = useAuthedQuery(api.modelsList.listPage, orgId ? { orgId, ...modelsQueryArgs(state, now) } : "skip");
  const counts = useAuthedQuery(api.modelsList.segmentCounts, orgId ? { orgId, now } : "skip");
  const { data: items, total, isLoading } = usePaginatedTableResult(page as { items: ModelSource[]; total: number; totalPages: number } | undefined);
  const categories = useCategoriesWithParent(orgId);
  const tags = useOrgTags(orgId);

  const [dialog, setDialog] = React.useState<Dialog>(null);
  const [bulkIds, setBulkIds] = React.useState<Set<string>>(new Set());
  const photos = React.useMemo(() => new Map(items.map((m) => [m.id, m.media])), [items]);
  const categoryNames = React.useMemo(() => new Map(items.map((m) => [m.id, m.category?.name])), [items]);

  useKeyboardShortcut("n", () => canCreate && router.push("/assets/models?new-model=1")); // the model sheet (ModelSheetHost, in the assets layout)

  const verbs = useModelVerbs({ onChanged: () => {} });
  const seen = React.useRef(new Map<string, ModelSource>());
  React.useEffect(() => {
    for (const m of items) seen.current.set(m.id, m);
  }, [items]);
  // ROI is derived server-side from revenue over fleet capital, cost-gated (absent rows print a dash); asked for only once its column is on.
  const [roiWanted, setRoiWanted] = React.useState(false);
  const want = React.useCallback(() => setRoiWanted(true), []);
  const roiIds = React.useMemo(() => items.map((m) => m.id), [items]);
  const roi = useAuthedQuery(api.roi.modelRoiPercents, orgId && roiWanted && roiIds.length > 0 ? { orgId, modelIds: roiIds } : "skip");
  const roiContext = React.useMemo(() => ({ rows: roi?.rows as RoiRows | undefined, want }), [roi, want]);
  const archiveSelected = (ids: string[]) =>
    void verbs.archiveMany(ids.flatMap((id) => (seen.current.get(id) ? [{ id, name: seen.current.get(id)!.name, isActive: seen.current.get(id)!.isActive }] : [])));
  const rows = items.map((m) => {
    const row = modelRowOf(
      m,
      buildModelActions(
        {
          onOpen: () => router.push(`/assets/models/${m.id}`),
          onEdit: canUpdate ? () => router.push(`/assets/models?edit-model=${m.id}`) : undefined,
          onEditRates: canUpdate ? () => openBulk("edit-rates", [m.id]) : undefined,
          onAssignChecks: canChecks ? () => openBulk("assign-checks", [m.id]) : undefined,
          onDuplicate: canCreate ? () => router.push(`/assets/models?duplicate-model=${m.id}`) : undefined,
          onArchive: canArchive ? () => void verbs.archive(m.id, m.name) : undefined,
          onRestore: canUpdate ? () => void verbs.restore(m.id, m.name) : undefined,
        },
        { name: m.name, isActive: m.isActive },
      ),
    );
    // Available reads red at 0 (desktop cell; the phone folds the same number into its sub line); ROI is a lazy cell.
    return { ...row, cells: { roi: <RoiCell id={m.id} />, ...(isOutOfStock(m) ? { available: <ToneText tone="error" mono>{factText(row.facts.available)}</ToneText> } : {}) } };
  });

  const openBulk = (kind: "edit-rates" | "assign-checks", ids: string[]) => {
    setBulkIds(new Set(ids));
    setDialog(kind);
  };
  const primary: ListPrimary | undefined = canCreate ? { label: "+ New model", onSelect: () => router.push("/assets/models?new-model=1") } : undefined;
  const pageMenu = modelsPageMenu({ canCreate, canUpdate, push: router.push, now, setDialog });

  return (
    <RoiContext.Provider value={roiContext}>
      <ListPage
        spec={MODELS_SPEC}
        title="Models"
        titleMenu={gearListSwitchMenu("models", router.push)}
        subline="Everything you own or hire out, by model"
        noun="models"
        bulkNoun="model"
        searchPlaceholder="Search name, maker, model number or SKU"
        segments={modelSegments(counts as Record<string, number> | undefined)}
        filters={modelFilters(
          (categories ?? []).map((c) => ({ id: c.id, name: c.name, parentName: c.parent?.name ?? null })),
          tags,
          (counts as { manufacturers?: string[] } | undefined)?.manufacturers,
        )}
        columns={MODEL_COLUMNS}
        columnsKey="models"
        rows={rows}
        total={total}
        loading={isLoading}
        itemHeader={MODEL_ITEM_HEADER}
        itemSortKey={MODEL_ITEM_SORT_KEY}
        leading={(row) => <ListThumb photo={photos.get(row.id)} category={categoryNames.get(row.id)} alt={row.title} />}
        primary={primary}
        pageMenu={pageMenu}
        bulk={(ids) =>
          buildModelBulkActions({
            onEditRates: canUpdate ? () => openBulk("edit-rates", ids) : undefined,
            onAssignChecks: canChecks ? () => openBulk("assign-checks", ids) : undefined,
            onArchive: canArchive ? () => archiveSelected(ids) : undefined,
          })
        }
        empty={{
          title: "No models yet",
          description: "A model is a type of gear: its rates, checks and accessories. Add one to start tracking units.",
          action: primary,
        }}
        toolbarExtra={<UrlSavedViewsMenu tableId="models" spec={MODELS_SPEC} state={state} setState={setState} />}
      />
      <CSVImportDialog type="models" open={dialog === "import"} onOpenChange={(o) => !o && setDialog(null)} />
      <CSVImportDialog type="rates" open={dialog === "rates-import"} onOpenChange={(o) => !o && setDialog(null)} />
      <BulkRateUpdateDialog open={dialog === "edit-rates"} onOpenChange={(o) => !o && setDialog(null)} selectedModelIds={bulkIds} onSuccess={() => setDialog(null)} />
      <BulkAssignChecksDialog open={dialog === "assign-checks"} onOpenChange={(o) => !o && setDialog(null)} selectedModelIds={bulkIds} onSuccess={() => setDialog(null)} />
    </RoiContext.Provider>
  );
}
