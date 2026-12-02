"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";

import { BulkBar } from "@/components/ui/bulk-bar";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { LineRowList, visibleRowIds } from "@/components/ui/line-row";
import { ListSegments } from "@/components/ui/list-page-parts";
import { useFormatters } from "@/components/providers/format-provider";
import { contentsList, contentsSegmentsFor, inContentsSegment, type ContentsItem, type ContentsSegmentKey } from "@/lib/location-record";
import { plural } from "@/lib/list-write-toast";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { ActionMenuSpec, BulkAction, FactColumn, LineRowData } from "@/lib/primitives/types";
import { buildLocationJobActions } from "@/lib/row-actions/location-tabs";
import { assetStatusLabels, bulkAssetStatusLabels, kitStatusLabels, projectStatusLabels, formatLabel } from "@/lib/status-labels";
import { getStatusIntent } from "@/lib/status-colors";
import { contentsHref } from "./use-location-verbs";
import { useReportSelection, type LocationDetail } from "./use-location-record";

const PAGE = 25;

const footer = "flex items-center gap-3 border-t border-line pt-2 text-caption text-muted";
const KIND_WORD = { asset: "Serialised", bulk: "Bulk", kit: "Kit" } as const;

function statusOf(i: ContentsItem) {
  if (i.kind === "kit") return { label: kitStatusLabels[i.status] ?? formatLabel(i.status), intent: getStatusIntent("kit", i.status) };
  const cat = i.kind === "bulk" ? "bulkAsset" : "asset";
  const labels = i.kind === "bulk" ? bulkAssetStatusLabels : assetStatusLabels;
  return { label: labels[i.status] ?? formatLabel(i.status), intent: getStatusIntent(cat, i.status) };
}

/** A footer that grows by a page: `n items`, `Show 25 more · n left`. */
function Footer({ total, shown, noun, onMore, extra }: { total: number; shown: number; noun: string; onMore: () => void; extra?: string }) {
  const left = total - shown;
  return (
    <div className={footer}>
      <span>{plural(total, noun)}{extra ? ` · ${extra}` : ""}</span>
      {left > 0 ? <button type="button" className="ml-auto min-h-11 text-link hover:underline md:min-h-0" onClick={onMore}>Show {Math.min(PAGE, left)} more · {left} left</button> : null}
    </div>
  );
}

const CONTENT_COLUMNS: FactColumn[] = [
  { id: "kind", header: "Kind" },
  { id: "bin", header: "Bin" },
  { id: "case", header: "In case" },
  { id: "job", header: "Job" },
  { id: "status", header: "Status" },
];

/** The Bin filter word: `Bin: B2 ✕` once chosen, else `Bin ▾`, opening a small list of the place's bins (and `No bin`). */
function BinFilter({ bins, value, onChange }: { bins: { id: string; name: string }[]; value: string | null; onChange: (v: string | null) => void }) {
  const [open, setOpen] = React.useState(false);
  const name = value === "" ? "No bin" : bins.find((b) => b.id === value)?.name;
  if (bins.length === 0) return null;
  return (
    <div className="relative">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} className="min-h-11 text-table-cell font-medium text-link hover:underline md:min-h-0" onClick={() => (value != null ? onChange(null) : setOpen((o) => !o))}>
        {value != null ? `Bin: ${name} ✕` : "Bin ▾"}
      </button>
      {open ? (
        <ul role="listbox" aria-label="Bin" className="absolute z-20 mt-1 max-h-60 min-w-40 overflow-auto rounded-[var(--r)] border border-line bg-card py-1 shadow-lg">
          {[{ id: "", name: "No bin" }, ...bins].map((b) => (
            <li key={b.id} role="option" aria-selected={false}>
              <button type="button" className="block min-h-11 w-full px-3 text-left text-table-cell hover:bg-elev md:min-h-8" onClick={() => { onChange(b.id); setOpen(false); }}>{b.name}</button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Contents: what is stored in this place AND in its bins (the read caps each kind at 50). Segments, a Bin filter,
 * search, columns for bin / case / job, checkboxes, a row ⋯ and a bulk bar; every verb is the existing move / label write.
 */
export function ContentsTab({ items, truncated, bins, menu, bulk, onStartCount }: {
  items: ContentsItem[];
  truncated: boolean;
  bins: { id: string; name: string }[];
  menu: (i: ContentsItem) => ActionMenuSpec;
  bulk: (ids: string[]) => BulkAction[];
  /** `Start a count ›` (the simple count dialog). */
  onStartCount?: () => void;
}) {
  const router = useRouter();
  const [seg, setSeg] = React.useState<ContentsSegmentKey>("all");
  const [bin, setBin] = React.useState<string | null>(null);
  const [q, setQ] = React.useState("");
  const [shown, setShown] = React.useState(PAGE);
  const matched = React.useMemo(() => contentsList(items, seg, q, bin), [items, seg, q, bin]);
  const rows: LineRowData[] = matched.slice(0, shown).map((i) => ({
    id: i.id,
    kind: i.kind === "kit" ? "kit" : "gear",
    title: i.assetTag,
    subtitle: i.name || undefined,
    facts: {
      kind: { kind: "text", label: KIND_WORD[i.kind] },
      bin: { kind: "text", label: i.binName ?? "—" },
      case: { kind: "text", label: i.inCase?.assetTag ?? "—" },
      job: { kind: "text", label: i.job ? `${i.job.number} ${i.job.name}` : "—" },
    },
    status: statusOf(i),
    menu: menu(i),
    href: contentsHref(i),
    onOpen: () => router.push(contentsHref(i)),
  }));
  const selection = useRowSelection(visibleRowIds([{ section: { id: "contents", title: "" }, rows, headless: true }]));
  useReportSelection(selection.count);
  const segments = contentsSegmentsFor(bins.length > 0).map((s) => ({ key: s.key, label: s.label, count: items.filter((i) => inContentsSegment(i, s.key)).length }));

  if (items.length === 0) return <EmptyState title="Nothing stored here" description="Move gear here from its own page, or scan it in." />;
  return (
    <div className="space-y-3">
      <ListSegments segments={segments} value={seg} onChange={(k) => { setSeg(k as ContentsSegmentKey); setShown(PAGE); }} />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="relative min-w-48 md:max-w-xs md:flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <Input aria-label="Search the contents" placeholder="Search tag, name, bin or case" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} className="h-9 pl-8 text-base md:text-ui-text" />
        </div>
        <BinFilter bins={bins} value={bin} onChange={(v) => { setBin(v); setShown(PAGE); }} />
        {onStartCount ? <button type="button" className="ml-auto min-h-11 text-table-cell font-medium text-link hover:underline md:min-h-0" onClick={onStartCount}>Start a count ›</button> : null}
      </div>
      {rows.length === 0 ? <p className="py-8 text-table-cell text-muted">Nothing matches.</p> : <LineRowList rows={rows} columns={CONTENT_COLUMNS} selection={selection} itemHeader="Tag" />}
      <Footer total={matched.length} shown={rows.length} noun="item" onMore={() => setShown((n) => n + PAGE)} extra={truncated ? "the list shows the first 50 of each kind" : undefined} />
      {selection.count > 0 ? <BulkBar selection={selection} actions={bulk([...selection.selected])} noun="item" /> : null}
    </div>
  );
}

type Bin = LocationDetail["children"][number];
const BIN_COLUMNS: FactColumn[] = [
  { id: "stored", header: "Stored", align: "end" },
  { id: "fill", header: "Full", align: "end" },
  { id: "moved", header: "Last move" },
  { id: "status", header: "Label" },
];

/** Bins: each child with its stored count, percent full, last movement (its one writer stamps it) and label state. */
export function BinsTab({ bins, menu, bulk }: { bins: Bin[]; menu: (b: Bin) => ActionMenuSpec; bulk: (ids: string[]) => BulkAction[] }) {
  const router = useRouter();
  const { formatDate } = useFormatters();
  const rows: LineRowData[] = bins.map((b) => ({
    id: b.id,
    kind: "asset",
    title: b.name,
    facts: {
      stored: { kind: "text", label: b.capacity != null ? `${b.stored} / ${b.capacity}` : String(b.stored) },
      fill: { kind: "text", label: b.fill != null ? `${b.fill}%` : "—" },
      moved: { kind: "text", label: b.lastMovement != null ? formatDate(new Date(b.lastMovement)) : "—" },
    },
    status: b.labelState === "printed" ? undefined : { label: "no label", intent: "warning" },
    menu: menu(b),
    href: `/locations/${b.id}`,
    onOpen: () => router.push(`/locations/${b.id}`),
  }));
  const selection = useRowSelection(visibleRowIds([{ section: { id: "bins", title: "" }, rows, headless: true }]));
  useReportSelection(selection.count);
  if (bins.length === 0) return <EmptyState title="No bins yet" description="Bins are locations inside this one: create a location and put it inside this place." />;
  return (
    <div className="space-y-3">
      <LineRowList rows={rows} columns={BIN_COLUMNS} selection={selection} itemHeader="Bin" />
      <div className={footer}><span>{plural(bins.length, "bin")}</span></div>
      {selection.count > 0 ? <BulkBar selection={selection} actions={bulk([...selection.selected])} noun="bin" /> : null}
    </div>
  );
}

const JOB_COLUMNS: FactColumn[] = [{ id: "from", header: "From here" }, { id: "client", header: "Client" }, { id: "created", header: "Created" }, { id: "status", header: "Status" }];

/** Jobs at this place or with this place's gear out on them, `n assets from here` (newest first, the read caps it at 20). */
export function JobsTab({ projects }: { projects: LocationDetail["projects"] }) {
  const router = useRouter();
  const { formatDate } = useFormatters();
  const rows: LineRowData[] = projects.map((p) => ({
    id: p.id,
    kind: "job",
    title: p.projectNumber,
    subtitle: p.name,
    facts: { from: { kind: "text", label: p.assetsFromHere > 0 ? `${plural(p.assetsFromHere, "asset")} from here` : "—" }, client: { kind: "text", label: p.client?.name || "—" }, created: { kind: "text", label: formatDate(new Date(p.createdAt)) } },
    status: { label: projectStatusLabels[p.status] ?? formatLabel(p.status), intent: getStatusIntent("project", p.status) },
    menu: buildLocationJobActions({ onOpen: () => router.push(`/projects/${p.id}`), onWarehouse: () => router.push(`/warehouse/${p.id}`) }),
    href: `/projects/${p.id}`,
    onOpen: () => router.push(`/projects/${p.id}`),
  }));
  if (projects.length === 0) return <EmptyState title="No jobs here" description="Jobs that name this place as their location appear here." />;
  return (
    <div className="space-y-3">
      <LineRowList rows={rows} columns={JOB_COLUMNS} itemHeader="Job" />
      <div className={footer}><span>{plural(projects.length, "job")}</span><Link href="/projects" className="ml-auto text-link hover:underline">All jobs ›</Link></div>
    </div>
  );
}
