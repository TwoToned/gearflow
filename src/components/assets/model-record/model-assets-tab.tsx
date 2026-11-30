"use client";

import * as React from "react";
import Link from "next/link";
import { Search } from "lucide-react";

import { BulkBar } from "@/components/ui/bulk-bar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { LineRowList, visibleRowIds } from "@/components/ui/line-row";
import { FilterWord, ListSegments } from "@/components/ui/list-page-parts";
import { StatusWord } from "@/components/ui/status-word";
import { useStableNow } from "@/hooks/use-stable-now";
import { useFormatters } from "@/components/providers/format-provider";
import { ASSET_ITEM_HEADER, assetRowOf, type AssetKind, type AssetSource } from "@/lib/list-views/assets";
import {
  ASSET_SEGMENTS, inSegment, matchesFilters, overdue, resolveAssetSort, sortAssets,
  type AssetSegmentKey, type AssetSortKey, type ModelAssetExtra, type ModelAssetRow,
} from "@/lib/model-record";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { ActionMenuSpec, FactColumn, LineRowData } from "@/lib/primitives/types";
import { conditionLabels } from "@/lib/status-labels";
import { useCanDo } from "@/lib/use-permissions";
import { plural } from "@/lib/list-write-toast";
import type { ModelLabel } from "@/lib/model-labels";
import { useModelAssetVerbs } from "./use-model-asset-verbs";
import { useReportSelection, type ModelAsset, type ModelBulk, type ModelDetail } from "./use-model-record";

const PAGE = 25;

const SERIAL_COLUMNS: FactColumn[] = [
  { id: "serial", header: "Serial", sortKey: "serialNumber" },
  { id: "status", header: "Status", sortKey: "status" },
  { id: "condition", header: "Condition", sortKey: "condition" },
  { id: "location", header: "Location", sortKey: "location" },
  { id: "nextDue", header: "Next due", sortKey: "nextDue" },
  { id: "onJob", header: "On job", sortKey: "onJob" },
];

const BULK_COLUMNS: FactColumn[] = [
  { id: "available", header: "Available", align: "end" },
  { id: "total", header: "Total", align: "end" },
  { id: "status", header: "Status", sortKey: "status" },
  { id: "location", header: "Location", sortKey: "location" },
];

const CONDITION_OPTIONS = Object.entries(conditionLabels).map(([value, label]) => ({ value, label }));

/** An asset or bulk row as the one shape the list rules read. */
const asRow = (a: ModelAsset | ModelBulk): ModelAssetRow => ({
  id: a.id,
  assetTag: a.assetTag,
  serialNumber: "serialNumber" in a ? a.serialNumber : null,
  customName: "customName" in a ? a.customName : null,
  status: a.status,
  condition: "condition" in a ? (a.condition as string | null) : null,
  location: a.location,
});

/** The tab's own view state (segment, search, filter words, sort, page). Local: the tab itself is the URL's `?tab=`. */
function useListState() {
  const [seg, setSegState] = React.useState<AssetSegmentKey>("all");
  const [q, setQState] = React.useState("");
  const [location, setLocationState] = React.useState<string[]>([]);
  const [condition, setConditionState] = React.useState<string[]>([]);
  const [sort, setSort] = React.useState<{ key: AssetSortKey; dir: "asc" | "desc" }>({ key: "assetTag", dir: "asc" });
  const [shown, setShown] = React.useState(PAGE);
  // Any change to what is listed starts again from the first page.
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setShown(PAGE); };
  return {
    seg, q, location, condition, sort, shown,
    setSeg: reset(setSegState), setQ: reset(setQState), setLocation: reset(setLocationState), setCondition: reset(setConditionState),
    clear: () => { setQState(""); setLocationState([]); setConditionState([]); setShown(PAGE); },
    more: () => setShown((n) => n + PAGE),
    onSort: (key: string) => {
      const k = resolveAssetSort(key);
      setSort((s) => (s.key === k ? { key: k, dir: s.dir === "asc" ? "desc" : "asc" } : { key: k, dir: "asc" }));
    },
  };
}

type ListState = ReturnType<typeof useListState>;

function Toolbar({ s, kind, locationOptions }: { s: ListState; kind: AssetKind; locationOptions: { value: string; label: string }[] }) {
  const filtered = s.q.trim() !== "" || s.location.length > 0 || s.condition.length > 0;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <div className="relative min-w-48 flex-1 md:max-w-xs">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
        <Input aria-label="Search this model's assets" placeholder="Search tag, serial or name" value={s.q} onChange={(e) => s.setQ(e.target.value)} className="h-9 pl-8 text-base md:text-ui-text" />
      </div>
      <FilterWord def={{ key: "location", label: "Location", options: locationOptions }} chosen={s.location} onChange={s.setLocation} />
      {kind === "serialized" ? <FilterWord def={{ key: "condition", label: "Condition", options: CONDITION_OPTIONS }} chosen={s.condition} onChange={s.setCondition} /> : null}
      {filtered ? <button type="button" className="text-table-cell text-muted hover:text-ink" onClick={s.clear}>Clear</button> : null}
    </div>
  );
}

interface RowCtx {
  kind: AssetKind;
  byId: Map<string, ModelAsset | ModelBulk>;
  extras: Record<string, ModelAssetExtra>;
  now: number;
  formatDate: (d: Date) => string;
  menu: (id: string, jobId: string | undefined) => ActionMenuSpec;
}

/** One list row: the Assets list's own row mapping, plus the status word, the due date (red when overdue) and the job link. */
function listRow(r: ModelAssetRow, c: RowCtx): LineRowData {
  const x = c.extras[r.id];
  const row = assetRowOf(c.byId.get(r.id) as unknown as AssetSource, c.kind, x ?? {}, c.menu(r.id, x?.job?.id));
  return { ...row, cells: { status: row.status && <StatusWord status={row.status} />, ...extraCells(x, c) } };
}

function extraCells(x: ModelAssetExtra | undefined, c: RowCtx): Record<string, React.ReactNode> {
  const cells: Record<string, React.ReactNode> = {};
  if (x?.nextDue != null) {
    const late = overdue(x, c.now);
    cells.nextDue = <span className={late ? "text-t-out" : "text-ink-2"}>{late ? "● " : ""}{c.formatDate(new Date(x.nextDue))}</span>;
  }
  if (x?.job) cells.onJob = <Link href={`/projects/${x.job.id}`} className="text-link hover:underline"><span className="t-mono">{x.job.number}</span> {x.job.name}</Link>;
  return cells;
}

function EmptyModel({ kind, modelId }: { kind: AssetKind; modelId: string }) {
  const canCreate = useCanDo("asset", "create");
  return (
    <EmptyState
      title={kind === "serialized" ? "No assets yet" : "No bulk stock yet"}
      description="Add the first unit of this model."
      action={canCreate ? <Button size="sm" asChild><Link href={`/assets/registry?new=${kind}&modelId=${modelId}`}>New asset</Link></Button> : undefined}
    />
  );
}

function Footer({ total, shown, onMore }: { total: number; shown: number; onMore: () => void }) {
  const left = total - shown;
  return (
    <div className="flex items-center gap-3 border-t border-line pt-2 text-caption text-muted">
      <span>{plural(total, "asset")}</span>
      {left > 0 ? (
        <button type="button" className="ml-auto min-h-11 text-link hover:underline md:min-h-0" onClick={onMore}>
          Show {Math.min(PAGE, left)} more · {left} left
        </button>
      ) : null}
    </div>
  );
}

/**
 * The model's Assets: the Assets list filtered to this model (no head, no model column): segments,
 * search, Location / Condition words, sortable columns with an allow-listed sort, checkboxes, a
 * bulk bar and a row ⋯. Everything it does is an existing write; the rule for what each row offers
 * is `buildModelAssetActions`.
 */
export function ModelAssetsTab({ model, orgId, extras, labels, onChanged }: {
  model: ModelDetail;
  orgId: string | undefined;
  extras: Record<string, ModelAssetExtra>;
  labels: ModelLabel[];
  onChanged: () => void;
}) {
  const now = useStableNow();
  const { formatDate } = useFormatters();
  const kind: AssetKind = model.assetType === "SERIALIZED" ? "serialized" : "bulk";
  // Retired units come from their own list (`models.detail.retiredAssets`): they only ever appear in the Retired segment.
  const targets = React.useMemo(
    () => (kind === "serialized" ? [...model.assets, ...model.retiredAssets] : model.bulkAssets) as (ModelAsset | ModelBulk)[],
    [kind, model.assets, model.retiredAssets, model.bulkAssets],
  );
  const s = useListState();
  const verbs = useModelAssetVerbs({ orgId, kind, targets, modelName: model.name, labels, onChanged });

  const all = React.useMemo(() => targets.map(asRow), [targets]);
  const filters = React.useMemo(() => ({ q: s.q, location: s.location, condition: s.condition }), [s.q, s.location, s.condition]);
  const segment: AssetSegmentKey = kind === "serialized" ? s.seg : "all";
  const matched = React.useMemo(
    () => sortAssets(all.filter((a) => inSegment(a, segment, extras[a.id], now) && matchesFilters(a, filters)), s.sort.key, s.sort.dir, extras),
    [all, segment, extras, now, filters, s.sort],
  );
  const page = matched.slice(0, s.shown);
  const byId = React.useMemo(() => new Map(targets.map((t) => [t.id, t])), [targets]);
  const rows = page.map((r) => listRow(r, { kind, byId, extras, now, formatDate: (d) => formatDate(d), menu: verbs.rowMenu }));
  const selection = useRowSelection(visibleRowIds([{ section: { id: "assets", title: "" }, rows, headless: true }]));
  useReportSelection(selection.count);

  if (targets.length === 0) return <EmptyModel kind={kind} modelId={model.id} />;

  const locationOptions = [...new Set(all.map((a) => a.location?.name).filter((n): n is string => !!n))].sort().map((n) => ({ value: n, label: n }));
  const segments = ASSET_SEGMENTS.map((g) => ({ key: g.key, label: g.label, count: all.filter((a) => inSegment(a, g.key, extras[a.id], now)).length })).filter((g) => g.key !== "retired" || g.count > 0);

  return (
    <div className="space-y-3">
      {kind === "serialized" ? <ListSegments segments={segments} value={s.seg} onChange={(k) => s.setSeg(k as AssetSegmentKey)} /> : null}
      <Toolbar s={s} kind={kind} locationOptions={locationOptions} />
      {rows.length === 0 ? (
        <p className="py-8 text-table-cell text-muted">No assets match. <button type="button" className="text-link hover:underline" onClick={s.clear}>Clear filters</button></p>
      ) : (
        <LineRowList rows={rows} columns={kind === "serialized" ? SERIAL_COLUMNS : BULK_COLUMNS} selection={selection} itemHeader={ASSET_ITEM_HEADER} itemSortKey="assetTag" sort={s.sort} onSort={s.onSort} />
      )}
      <Footer total={matched.length} shown={page.length} onMore={s.more} />
      {selection.count > 0 ? <BulkBar selection={selection} actions={verbs.bulkActions([...selection.selected])} noun="asset" /> : null}
      {verbs.dialogs}
    </div>
  );
}
