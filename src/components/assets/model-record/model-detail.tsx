"use client";
// use-client: one-shot model read + URL-driven tabs (R-8.1.1)

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useConvex, useConvexAuth } from "convex/react";

import { api } from "../../../../convex/_generated/api";
import { AssetSheet, type AssetSheetState } from "@/components/assets/asset-sheet";
import { DUPLICATE_MODEL_PARAM, MODEL_SAVED_EVENT } from "@/components/assets/model-sheet-host";
import { ModelChecksTab } from "@/components/assets/model-checks-tab";
import { ModelPrintLabelsDialog } from "@/components/assets/model-print-labels-dialog";
import { ModelRoiTab } from "@/components/assets/model-roi-tab";
import type { MediaItem } from "@/components/media/media-uploader";
import { PageMeta } from "@/components/layout/page-meta";
import { Button } from "@/components/ui/button";
import { DetailHeader, type DetailHeaderProps } from "@/components/ui/detail-header";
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
import { modelStock, modelTabItems, rateWords, resolveModelTab, type ModelStock, type ModelTabKey } from "@/lib/model-record";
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

/** The tab is the URL's `?tab=`; Overview is the absence of it. */
function useModelTab(): [ModelTabKey, (t: ModelTabKey) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const set = useCallback((t: ModelTabKey) => {
    const next = new URLSearchParams(params.toString());
    if (t === "overview") next.delete("tab"); else next.set("tab", t);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [params, pathname, router]);
  return [resolveModelTab(params.get("tab")), set];
}

/** The header's verbs and what they are allowed to do: the primary, the ⋯, the keys `e` and `n`. */
/** `?edit-model=<id>` opens the model sheet hosted in the assets layout; the current `?tab=` is kept. */
function useOpenModelSheet(param: string, modelId: string, allowed: boolean): (() => void) | undefined {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return allowed ? () => {
    const next = new URLSearchParams(params.toString());
    next.set(param, modelId);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  } : undefined;
}

function usePageActions(model: ModelDetail, refetch: () => void, labelCount: number, openLabels: () => void) {
  const router = useRouter();
  const verbs = useModelVerbs({ onChanged: refetch });
  const may = { create: useCanDo("model", "create"), update: useCanDo("model", "update"), archive: useCanDo("model", "delete"), asset: useCanDo("asset", "create") };
  const kind = model.assetType === "SERIALIZED" ? "serialized" : "bulk";
  const openEdit = useOpenModelSheet("edit-model", model.id, may.update);
  // Duplicate is the create sheet pre-filled from this model (accessories and checks copy with it), not an instant write.
  const openDuplicate = useOpenModelSheet(DUPLICATE_MODEL_PARAM, model.id, may.create);
  // A serialised model opens the short sheet over this page (model fixed); bulk stock keeps the full sheet.
  const openNewAsset = useOpenModelSheet(NEW_ASSET_PARAM, model.id, may.asset && model.isActive);
  const newAsset = kind === "serialized" ? openNewAsset : may.asset && model.isActive ? () => router.push(`/assets/registry?new=${kind}&modelId=${model.id}`) : undefined;
  const restore = may.update ? () => void verbs.restore(model.id, model.name) : undefined;
  useKeyboardShortcut("e", () => openEdit?.(), !!openEdit);
  useKeyboardShortcut("n", () => newAsset?.(), !!newAsset);

  const menu = buildModelPageActions({ name: model.name, isActive: model.isActive, labelCount }, {
    onEdit: openEdit,
    onDuplicate: openDuplicate,
    onPrintLabels: openLabels,
    onArchive: may.archive ? () => void verbs.archive(model.id, model.name) : undefined,
    onRestore: restore,
  });
  const action = model.isActive ? newAsset : restore;
  const primary: DetailHeaderProps["primary"] = action ? { label: model.isActive ? "+ New asset" : "Restore model", onSelect: action } : undefined;
  return { openEdit, restore, menu, primary };
}

/** Bulk stock edit is a sheet over this page (`?edit-asset=<id>`, D62); the old edit route forwards here. */
function BulkStockSheet({ model }: { model: ModelDetail }) {
  const router = useRouter();
  const params = useSearchParams();
  const mayEdit = useCanDo("asset", "update");
  const row = mayEdit ? model.bulkAssets.find((b) => b.id === params.get("edit-asset")) : undefined;
  const state: AssetSheetState | null = row
    ? {
        mode: "edit",
        kind: "bulk",
        values: {
          id: row.id, modelId: row.modelId, assetTag: row.assetTag, totalQuantity: row.totalQuantity,
          purchasePricePerUnit: row.purchasePricePerUnit ?? undefined, locationId: row.locationId ?? "",
          status: row.status as never, notes: row.notes ?? "", isActive: row.isActive, tags: row.tags ?? [],
        },
      }
    : null;
  return <AssetSheet state={state} onClose={() => router.replace(`/assets/models/${model.id}?tab=assets`)} />;
}

const NEW_ASSET_PARAM = "new-asset";

/** `+ New asset` on a serialised model: the SHORT sheet (`?new-asset=<modelId>`), model fixed, `Create and add another`. */
function NewAssetSheet({ model, refetch }: { model: ModelDetail; refetch: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const may = useCanDo("asset", "create");
  const open = may && model.isActive && model.assetType === "SERIALIZED" && params.get(NEW_ASSET_PARAM) === model.id;
  const close = () => {
    const next = new URLSearchParams(params.toString());
    next.delete(NEW_ASSET_PARAM);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const state: AssetSheetState | null = open
    ? { mode: "create", kind: "serialized", defaults: { modelId: model.id }, short: { modelName: model.name, requiresTestAndTag: model.requiresTestAndTag } }
    : null;
  return <AssetSheet state={state} onClose={close} onSaved={refetch} />;
}

/** The phone's sticky primary above the bottom nav; absent while a bulk bar is up (they would stack). */
function PhonePrimary({ primary }: { primary: DetailHeaderProps["primary"] }) {
  if (!primary) return null;
  return <PinnedAboveBottomNav><Button className="h-11 w-full" onClick={primary.onSelect}>{primary.label}</Button></PinnedAboveBottomNav>;
}

/** `Lighting · $85/day · $340/wk`: the identity line (sell rates, never cost). */
function headerMeta(model: ModelDetail, money: (n: number) => string): string[] {
  return [model.category?.name, ...rateWords(model, money)].filter((w): w is string => !!w);
}

function tabCounts(model: ModelDetail, checks: number | undefined) {
  const files = (model.media ?? []) as MediaItem[];
  const photos = files.filter((m) => m.type === "PHOTO").length;
  const assets = model.assetType === "SERIALIZED" ? model.assets.length : model.bulkAssets.length;
  return { assets, checks, documents: files.length - photos, photos };
}

function ArchivedStrip({ owned, onRestore }: { owned: number; onRestore?: () => void }) {
  return (
    <p className="text-table-cell text-ink-2">
      Archived. Hidden from the catalog and new quotes; its {owned} assets and every booking stay as they were.{" "}
      {onRestore ? <button type="button" className="font-medium text-link hover:underline" onClick={onRestore}>Restore model</button> : null}
    </p>
  );
}

interface BodyProps { model: ModelDetail; orgId: string | undefined; refetch: () => void; extras: ReturnType<typeof useModelExtras>; labels: ReturnType<typeof modelLabels>; media: MediaItem[] }

/** The non-Overview tab bodies. */
const BODIES: Record<Exclude<ModelTabKey, "overview">, (p: BodyProps) => React.ReactNode> = {
  assets: (p) => <ModelAssetsTab model={p.model} orgId={p.orgId} extras={p.extras} labels={p.labels} onChanged={p.refetch} />,
  checks: (p) => <ModelChecksTab modelId={p.model.id} />,
  documents: (p) => <ModelDocumentsTab modelId={p.model.id} documents={p.media.filter((m) => m.type !== "PHOTO")} onChanged={p.refetch} />,
  photos: (p) => <ModelPhotosTab modelId={p.model.id} photos={p.media.filter((m) => m.type === "PHOTO")} onChanged={p.refetch} />,
  roi: (p) => <ModelRoiTab modelId={p.model.id} />,
};

/** Overview has no rail (nothing shows twice); every other tab has its body and the rail. */
function TabArea({ tab, setTab, model, orgId, stock, onEdit, body }: {
  tab: ModelTabKey;
  setTab: (t: ModelTabKey) => void;
  model: ModelDetail;
  orgId: string | undefined;
  stock: ModelStock;
  onEdit: (() => void) | undefined;
  body: BodyProps;
}) {
  if (tab === "overview") return <ModelOverview model={model} orgId={orgId} stock={stock} extras={body.extras} openTab={setTab} onEdit={onEdit} onChanged={body.refetch} />;
  return (
    <div className="flex gap-8">
      <div className="min-w-0 flex-1" role="tabpanel" aria-labelledby={`model-${tab}`}>{BODIES[tab](body)}</div>
      <ModelRail model={model} stock={stock} tab={tab} onEdit={onEdit} onChanged={body.refetch} />
    </div>
  );
}

function ModelView({ model, orgId, refetch }: { model: ModelDetail; orgId: string | undefined; refetch: () => void }) {
  const isMobile = useIsMobile();
  const { formatCurrency } = useFormatters();
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [selected, setSelected] = useState(0);
  const [tab, setTab] = useModelTab();
  const kind = model.assetType === "SERIALIZED" ? "serialized" : "bulk";
  const stock: ModelStock = useMemo(() => modelStock(model.assetType, model.assets, model.bulkAssets), [model]);
  const labels = useMemo(() => modelLabels(model.name, model.assets, model.bulkAssets), [model]);
  const extras = useModelExtras(orgId, kind === "serialized" ? model.assets.map((a) => a.id) : []);
  const checkCount = useModelCheckItems(orgId, model.id)?.length;
  const media = (model.media ?? []) as MediaItem[];
  const { openEdit, restore, menu, primary } = usePageActions(model, refetch, labels.length, () => setLabelsOpen(true));
  // One money format across the model page (header, Earning, Value, rail): whole dollars, cents only when a figure has them.
  const meta = headerMeta(model, (n) => formatCurrency(n, { cents: "whenNeeded" }));
  const counts = tabCounts(model, checkCount);

  return (
    <SelectionReportContext.Provider value={setSelected}>
      <div className="space-y-5">
        <PageMeta title={model.name} />
        <DetailHeader
          title={model.name}
          status={model.isActive ? { label: "Active", intent: "success" } : { label: "Archived", intent: "neutral", outline: true }}
          meta={meta}
          phoneIdentity={meta.filter((m): m is string => typeof m === "string" && m.length > 0).join(" · ")}
          primary={isMobile ? undefined : primary}
          menu={menu}
          strip={model.isActive ? undefined : <ArchivedStrip owned={stock.owned} onRestore={restore} />}
        />
        <TabStrip items={modelTabItems(counts)} value={tab} onValueChange={(v) => setTab(v as ModelTabKey)} idPrefix="model" />
        <TabArea tab={tab} setTab={setTab} model={model} orgId={orgId} stock={stock} onEdit={openEdit} body={{ model, orgId, refetch, extras, labels, media }} />
        <PhonePrimary primary={isMobile && selected === 0 ? primary : undefined} />
      </div>
      <BulkStockSheet model={model} />
      <NewAssetSheet model={model} refetch={refetch} />
      <ModelPrintLabelsDialog open={labelsOpen} onOpenChange={setLabelsOpen} modelName={model.name} labels={labels} />
    </SelectionReportContext.Provider>
  );
}
