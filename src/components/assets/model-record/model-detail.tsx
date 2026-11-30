"use client";
// use-client: one-shot model read + URL-driven tabs (R-8.1.1)

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useConvex, useConvexAuth } from "convex/react";

import { api } from "../../../../convex/_generated/api";
import { AssetSheet, type AssetSheetState } from "@/components/assets/asset-sheet";
import { MODEL_SAVED_EVENT } from "@/components/assets/model-sheet-host";
import { ModelChecksTab } from "@/components/assets/model-checks-tab";
import { ModelPrintLabelsDialog } from "@/components/assets/model-print-labels-dialog";
import { ModelRoiTab } from "@/components/assets/model-roi-tab";
import type { MediaItem } from "@/components/media/media-uploader";
import { PageMeta } from "@/components/layout/page-meta";
import { Button } from "@/components/ui/button";
import { DetailHeader } from "@/components/ui/detail-header";
import { PinnedAboveBottomNav } from "@/components/ui/bulk-bar";
import { DetailPageSkeleton } from "@/components/ui/skeleton";
import { TabStrip } from "@/components/ui/tab-strip";
import { useFormatters } from "@/components/providers/format-provider";
import { useModelCheckItems } from "@/hooks/use-check-item-assignments";
import { useIsMobile } from "@/hooks/use-mobile";
import { useKeyboardShortcut } from "@/hooks/use-keyboard-shortcut";
import { useModelVerbs } from "@/hooks/use-model-verbs";
import { useServerQuery } from "@/hooks/use-server-query";
import { useActiveOrganization } from "@/lib/auth-client";
import { modelLabels } from "@/lib/model-labels";
import { modelStock, modelTabItems, rateWords, resolveModelTab, type ModelTabKey } from "@/lib/model-record";
import { buildModelPageActions } from "@/lib/row-actions/model";
import { useCanDo } from "@/lib/use-permissions";
import { ModelAssetsTab } from "./model-assets-tab";
import { ModelDocumentsTab, ModelPhotosTab } from "./model-files-tabs";
import { ModelOverview } from "./model-overview";
import { ModelRail } from "./model-rail";
import { SelectionReportContext, useModelExtras, type ModelDetail } from "./use-model-record";

function NotFound() {
  return (
    <div className="py-16 text-center">
      <p className="text-ui-text text-ink-2">Model not found.</p>
      <p className="mt-1 text-caption text-muted">It may have been deleted, or you don&apos;t have access to it.</p>
      <Button variant="line" size="sm" className="mt-4" asChild><Link href="/assets/models">Back to models</Link></Button>
    </div>
  );
}

/**
 * The model record page (§4.2, §9e), built like the asset page: `DetailHeader` (name, `Active` /
 * `Archived` dot-word, an identity line, `+ New asset` the one primary, ⋯ for the rest), controlled
 * `?tab=` underlined-word tabs with Overview first, and a context rail on every tab but Overview.
 * `?tab=roi` still deep-links from the Fleet ROI table; `?tab=details` falls back to Overview.
 */
export function ModelDetailPage({ id }: { id: string }) {
  const { data: org } = useActiveOrganization();
  const orgId = org?.id;
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const { data: model, isLoading, refetch } = useServerQuery({
    queryKey: ["model", orgId, id, isAuthenticated],
    queryFn: () => convex.query(api.models.detail, { id }),
    enabled: !!orgId && isAuthenticated,
  });

  // An edit saved from the model sheet (mounted in the assets layout) refreshes this one-shot read.
  useEffect(() => {
    const onSaved = (e: Event) => (e as CustomEvent<string>).detail === id && refetch();
    window.addEventListener(MODEL_SAVED_EVENT, onSaved);
    return () => window.removeEventListener(MODEL_SAVED_EVENT, onSaved);
  }, [id, refetch]);

  if (isLoading) return <DetailPageSkeleton />;
  if (!model) return <NotFound />;
  return <ModelView model={model} orgId={orgId} refetch={() => void refetch()} />;
}

function ModelView({ model, orgId, refetch }: { model: ModelDetail; orgId: string | undefined; refetch: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const isMobile = useIsMobile();
  const { formatCurrency } = useFormatters();
  const may = { create: useCanDo("model", "create"), update: useCanDo("model", "update"), archive: useCanDo("model", "delete"), asset: useCanDo("asset", "create"), editAsset: useCanDo("asset", "update") };
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [selected, setSelected] = useState(0);
  const verbs = useModelVerbs({ onChanged: refetch, onOpenModel: (to) => router.push(`/assets/models/${to}`) });

  const tab = resolveModelTab(params.get("tab"));
  const setTab = useCallback((t: ModelTabKey) => {
    const next = new URLSearchParams(params.toString());
    if (t === "overview") next.delete("tab"); else next.set("tab", t);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [params, pathname, router]);

  const kind = model.assetType === "SERIALIZED" ? "serialized" : "bulk";
  const targets = (kind === "serialized" ? model.assets : model.bulkAssets) as { id: string }[];
  const extras = useModelExtras(orgId, kind === "serialized" ? targets.map((t) => t.id) : []);
  const stock = useMemo(() => modelStock(model.assetType, model.assets, model.bulkAssets), [model]);
  const labels = useMemo(() => modelLabels(model.name, model.assets, model.bulkAssets), [model]);
  const checkItems = useModelCheckItems(orgId, model.id);
  const media = (model.media ?? []) as MediaItem[];
  const photos = media.filter((m) => m.type === "PHOTO");
  const documents = media.filter((m) => m.type !== "PHOTO");

  const openEdit = may.update ? () => {
    const next = new URLSearchParams(params.toString());
    next.set("edit-model", model.id);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  } : undefined;
  const newAsset = may.asset && model.isActive ? () => router.push(`/assets/registry?new=${kind}&modelId=${model.id}`) : undefined;
  const restore = may.update ? () => void verbs.restore(model.id, model.name) : undefined;
  useKeyboardShortcut("e", () => openEdit?.(), !!openEdit);
  useKeyboardShortcut("n", () => newAsset?.(), !!newAsset);

  const menu = buildModelPageActions(
    { name: model.name, isActive: model.isActive, labelCount: labels.length },
    {
      onEdit: openEdit,
      onDuplicate: may.create ? () => void verbs.duplicate(model.id) : undefined,
      onPrintLabels: () => setLabelsOpen(true),
      onArchive: may.archive ? () => void verbs.archive(model.id, model.name) : undefined,
      onRestore: restore,
    },
  );
  const primary = model.isActive ? (newAsset ? { label: "+ New asset", onSelect: newAsset } : undefined) : restore ? { label: "Restore model", onSelect: restore } : undefined;
  const meta = [model.category?.name, ...rateWords(model, (n) => formatCurrency(n, { cents: false }))].filter(Boolean) as string[];

  // Bulk stock edit is a sheet over this page (`?edit-asset=<id>`, D62); the old edit route forwards here.
  const editRow = may.editAsset ? model.bulkAssets.find((b) => b.id === params.get("edit-asset")) : undefined;
  const assetSheet: AssetSheetState | null = editRow
    ? {
        mode: "edit",
        kind: "bulk",
        values: {
          id: editRow.id, modelId: editRow.modelId, assetTag: editRow.assetTag, totalQuantity: editRow.totalQuantity,
          purchasePricePerUnit: editRow.purchasePricePerUnit ?? undefined, locationId: editRow.locationId ?? "",
          status: editRow.status as never, notes: editRow.notes ?? "", isActive: editRow.isActive, tags: editRow.tags ?? [],
        },
      }
    : null;

  const body = (() => {
    switch (tab) {
      case "assets": return <ModelAssetsTab model={model} orgId={orgId} extras={extras} labels={labels} onChanged={refetch} />;
      case "checks": return <ModelChecksTab modelId={model.id} />;
      case "documents": return <ModelDocumentsTab modelId={model.id} documents={documents} onChanged={refetch} />;
      case "photos": return <ModelPhotosTab modelId={model.id} photos={photos} onChanged={refetch} />;
      case "roi": return <ModelRoiTab modelId={model.id} />;
      default: return null;
    }
  })();

  return (
    <SelectionReportContext.Provider value={setSelected}>
      <div className="space-y-5">
        <PageMeta title={model.name} />
        <DetailHeader
          title={model.name}
          status={model.isActive ? { label: "Active", intent: "success" } : { label: "Archived", intent: "neutral", outline: true }}
          meta={meta}
          primary={isMobile ? undefined : primary}
          menu={menu}
          strip={model.isActive ? undefined : (
            <p className="text-table-cell text-ink-2">
              Archived. Hidden from the catalog and new quotes; its {stock.owned} assets and every booking stay as they were.{" "}
              {restore ? <button type="button" className="font-medium text-link hover:underline" onClick={restore}>Restore model</button> : null}
            </p>
          )}
        />
        <TabStrip
          items={modelTabItems({ assets: kind === "serialized" ? model.assets.length : model.bulkAssets.length, documents: documents.length, photos: photos.length, checks: checkItems?.length })}
          value={tab}
          onValueChange={(v) => setTab(v as ModelTabKey)}
          idPrefix="model"
        />
        {tab === "overview" ? (
          <ModelOverview model={model} orgId={orgId} stock={stock} extras={extras} openTab={setTab} onEdit={openEdit} onChanged={refetch} />
        ) : (
          <div className="flex gap-8">
            <div className="min-w-0 flex-1" role="tabpanel" aria-labelledby={`model-${tab}`}>{body}</div>
            <ModelRail model={model} stock={stock} tab={tab} onEdit={openEdit} onChanged={refetch} />
          </div>
        )}
        {isMobile && primary && selected === 0 ? (
          <PinnedAboveBottomNav><Button className="h-11 w-full" onClick={primary.onSelect}>{primary.label}</Button></PinnedAboveBottomNav>
        ) : null}
      </div>
      <AssetSheet state={assetSheet} onClose={() => router.replace(`/assets/models/${model.id}?tab=assets`)} />
      <ModelPrintLabelsDialog open={labelsOpen} onOpenChange={setLabelsOpen} modelName={model.name} labels={labels} />
    </SelectionReportContext.Provider>
  );
}
