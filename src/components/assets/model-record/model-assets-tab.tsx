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
import { ASSET_ITEM_HEADER, assetRowOf, type AssetSource } from "@/lib/list-views/assets";
import {
  ASSET_SEGMENTS, inSegment, matchesFilters, overdue, resolveAssetSort, sortAssets,
  type AssetSegmentKey, type AssetSortKey, type ModelAssetExtra, type ModelAssetRow,
} from "@/lib/model-record";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { FactColumn, LineRowData } from "@/lib/primitives/types";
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
  const kind = model.assetType === "SERIALIZED" ? "serialized" : "bulk";
  const targets = (kind === "serialized" ? model.assets : model.bulkAssets) as (ModelAsset | ModelBulk)[];
  const canCreate = useCanDo("asset", "create");
  const [seg, setSeg] = React.useState<AssetSegmentKey>("all");
  const [q, setQ] = React.useState("");
  const [location, setLocation] = React.useState<string[]>([]);
  const [condition, setCondition] = React.useState<string[]>([]);
  const [sort, setSort] = React.useState<{ key: AssetSortKey; dir: "asc" | "desc" }>({ key: "assetTag", dir: "asc" });
  const [shown, setShown] = React.useState(PAGE);
  const verbs = useModelAssetVerbs({ orgId, kind, targets, modelName: model.name, labels, onChanged });

  const all = React.useMemo(() => targets.map(asRow), [targets]);
  const filters = React.useMemo(() => ({ q, location, condition }), [q, location, condition]);
  const segment = kind === "serialized" ? seg : "all";
  const matched = React.useMemo(
    () => sortAssets(all.filter((a) => inSegment(a, segment, extras[a.id], now) && matchesFilters(a, filters)), sort.key, sort.dir, extras),
    [all, segment, extras, now, filters, sort],
  );
  const page = matched.slice(0, shown);
  const byId = React.useMemo(() => new Map(targets.map((t) => [t.id, t])), [targets]);

  const rows: LineRowData[] = page.map((r) => {
    const src = byId.get(r.id)!;
    const x = extras[r.id];
    const row = assetRowOf(src as unknown as AssetSource, kind, x ?? {}, verbs.rowMenu(r.id, x?.job?.id));
    const cells: Record<string, React.ReactNode> = { status: row.status && <StatusWord status={row.status} /> };
    if (kind === "serialized") {
      if (x?.nextDue != null) cells.nextDue = <span className={overdue(x, now) ? "text-t-out" : "text-ink-2"}>{overdue(x, now) ? "● " : ""}{formatDate(new Date(x.nextDue))}</span>;
      if (x?.job) cells.onJob = <Link href={`/projects/${x.job.id}`} className="text-link hover:underline"><span className="t-mono">{x.job.number}</span> {x.job.name}</Link>;
    }
    return { ...row, cells };
  });
  const selection = useRowSelection(visibleRowIds([{ section: { id: "assets", title: "" }, rows, headless: true }]));
  const picked = [...selection.selected];
  useReportSelection(selection.count);

  const locationOptions = [...new Set(all.map((a) => a.location?.name).filter((n): n is string => !!n))].sort().map((n) => ({ value: n, label: n }));
  const filtered = q.trim() !== "" || location.length > 0 || condition.length > 0;
  const clear = () => { setQ(""); setLocation([]); setCondition([]); };
  const onSort = (key: string) => {
    const k = resolveAssetSort(key);
    setSort((s) => (s.key === k ? { key: k, dir: s.dir === "asc" ? "desc" : "asc" } : { key: k, dir: "asc" }));
  };

  if (targets.length === 0) {
    return (
      <EmptyState
        title={kind === "serialized" ? "No assets yet" : "No bulk stock yet"}
        description="Add the first unit of this model."
        action={canCreate ? <Button size="sm" asChild><Link href={`/assets/registry?new=${kind}&modelId=${model.id}`}>New asset</Link></Button> : undefined}
      />
    );
  }

  return (
    <div className="space-y-3">
      {kind === "serialized" ? (
        <ListSegments
          segments={ASSET_SEGMENTS.map((s) => ({ key: s.key, label: s.label, count: all.filter((a) => inSegment(a, s.key, extras[a.id], now)).length })).filter((s) => s.key !== "retired" || s.count > 0)}
          value={seg}
          onChange={(k) => { setSeg(k as AssetSegmentKey); setShown(PAGE); }}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="relative min-w-48 flex-1 md:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <Input aria-label="Search this model's assets" placeholder="Search tag, serial or name" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} className="h-9 pl-8 text-base md:text-ui-text" />
        </div>
        <FilterWord def={{ key: "location", label: "Location", options: locationOptions }} chosen={location} onChange={(v) => { setLocation(v); setShown(PAGE); }} />
        {kind === "serialized" ? <FilterWord def={{ key: "condition", label: "Condition", options: CONDITION_OPTIONS }} chosen={condition} onChange={(v) => { setCondition(v); setShown(PAGE); }} /> : null}
        {filtered ? <button type="button" className="text-table-cell text-muted hover:text-ink" onClick={clear}>Clear</button> : null}
      </div>

      {rows.length === 0 ? (
        <p className="py-8 text-table-cell text-muted">
          {filtered ? "No assets match that. " : "None in this segment. "}
          {filtered ? <button type="button" className="text-link hover:underline" onClick={clear}>Clear filters</button> : null}
        </p>
      ) : (
        <LineRowList
          rows={rows}
          columns={kind === "serialized" ? SERIAL_COLUMNS : BULK_COLUMNS}
          selection={selection}
          itemHeader={ASSET_ITEM_HEADER}
          itemSortKey="assetTag"
          sort={sort}
          onSort={onSort}
        />
      )}

      <div className="flex items-center gap-3 border-t border-line pt-2 text-caption text-muted">
        <span>{plural(matched.length, "asset")}</span>
        {matched.length > page.length ? (
          <button type="button" className="ml-auto min-h-11 text-link hover:underline md:min-h-0" onClick={() => setShown((n) => n + PAGE)}>
            Show {Math.min(PAGE, matched.length - page.length)} more · {matched.length - page.length} left
          </button>
        ) : null}
      </div>

      {selection.count > 0 ? <BulkBar selection={selection} actions={verbs.bulkActions(picked)} noun="asset" /> : null}
      {verbs.dialogs}
    </div>
  );
}
