/**
 * The location record's derived facts and list rules (UX fidelity, §9n). Pure: no React, no Convex.
 * Nothing here is stored: the status word, the health rows and the Contents segments are derived on
 * read from what `locations.detail` already returns. The kit state it prints is the server's derived
 * key (`convex/lib/kitState.ts`), never a stored status.
 */
import type { TabStripItem } from "@/components/ui/tab-strip";
import type { ColorIntent } from "@/lib/status-colors";
import { plural } from "@/lib/list-write-toast";

const LOCATION_TAB_KEYS = ["overview", "contents", "bins", "jobs", "history", "files"] as const;
export type LocationTabKey = (typeof LOCATION_TAB_KEYS)[number];

const LABELS: Record<LocationTabKey, string> = {
  overview: "Overview",
  contents: "Contents",
  bins: "Bins",
  jobs: "Jobs",
  history: "History",
  files: "Files",
};

/** A bin (a location inside another) has no Bins or Jobs tab. */
function locationTabKeys(isBin: boolean): LocationTabKey[] {
  return isBin ? ["overview", "contents", "history", "files"] : [...LOCATION_TAB_KEYS];
}

/** The tab a `?tab=` value names; unknown, or not offered here, lands on Overview. */
export function resolveLocationTab(raw: string | null | undefined, isBin: boolean): LocationTabKey {
  const key = (raw ?? "").toLowerCase();
  return locationTabKeys(isBin).find((k) => k === key) ?? "overview";
}

export interface LocationTabCounts {
  contents?: number;
  bins?: number;
  jobs?: number;
  files?: number;
}

/** Counts sit in the count slot; a zero count is omitted. */
export function locationTabItems(isBin: boolean, counts: LocationTabCounts): TabStripItem[] {
  return locationTabKeys(isBin).map((value) => {
    const n = value === "overview" || value === "history" ? undefined : counts[value];
    return { value, label: LABELS[value], count: n && n > 0 ? n : undefined };
  });
}

/** `69% full` (amber from 85%), or the stored count when no capacity is set (a fill is never guessed). */
export function locationStatusWord(fill: number | null, stored: number): { label: string; intent: ColorIntent } {
  if (fill == null) return { label: plural(stored, "asset"), intent: "neutral" };
  return { label: `${fill}% full`, intent: fill >= 85 ? "warning" : "success" };
}

// ─── Health ──────────────────────────────────────────────────────────────

export interface LocationHealthInput {
  address: string | null;
  isBin: boolean;
  /** Units stored here (assets + bulk + kits): an empty place has nothing to count. */
  stored: number;
  labelState: "printed" | "not-printed";
  fill: number | null;
  children: { id: string; name: string; fill: number | null; labelState: "printed" | "not-printed" }[];
  kits: { assetTag: string; status: string }[];
}

export interface LocationHealthRow {
  key: string;
  tone: "error" | "warn" | "unknown" | "pass";
  title: string;
  detail?: string;
  /** The tab that owns the fix, or the verb (`labels`). */
  fix?: { label: string; tab?: LocationTabKey; verb?: "labels" };
}

const ORDER = { error: 0, unknown: 1, warn: 2, pass: 3 } as const;

/** `n of m checks clear` rows, worst first. A check that cannot run is `unknown`, never a pass. */
export function locationHealth(i: LocationHealthInput): LocationHealthRow[] {
  const full = fullPlaces(i);
  const rows: (LocationHealthRow | null)[] = [
    labelRow(i),
    kitRow(i),
    ...full.map((b): LocationHealthRow => ({ key: `full-${b.name}`, tone: "warn", title: `${b.name} is ${b.fill}% full`, fix: i.isBin ? undefined : { label: "Open bins", tab: "bins" } })),
    // Flow has no stocktake record, so this can only ever say "not checked"; an empty place has nothing to count.
    i.stored > 0 ? { key: "count", tone: "unknown", title: "Stocktake not checked", detail: "No count on record for this location." } : null,
    // Only a place with bins (or a bin with a capacity) has a capacity to be over.
    full.some((b) => b.fill > 100) || (i.isBin ? i.fill == null : i.children.length === 0) ? null : { key: "capacity", tone: "pass", title: "No bin over capacity" },
    i.address ? { key: "address", tone: "pass", title: "Address set" } : null,
  ];
  return rows.filter((r): r is LocationHealthRow => r != null).sort((a, b) => ORDER[a.tone] - ORDER[b.tone]);
}

function labelRow(i: LocationHealthInput): LocationHealthRow | null {
  const unprinted: { name: string }[] = i.isBin ? (i.labelState === "printed" ? [] : [{ name: "this bin" }]) : i.children.filter((b) => b.labelState !== "printed");
  if (unprinted.length === 0) return null;
  return {
    key: "labels",
    tone: "warn",
    title: i.isBin ? "No bin label printed" : `${plural(unprinted.length, "bin")} with no printed label`,
    detail: i.isBin ? undefined : unprinted.map((b) => b.name).join(", "),
    fix: { label: "Print labels", verb: "labels" },
  };
}

function kitRow(i: LocationHealthInput): LocationHealthRow | null {
  const incomplete = i.kits.filter((k) => k.status === "INCOMPLETE");
  if (incomplete.length === 0) return null;
  return { key: "kits", tone: "warn", title: `${plural(incomplete.length, "kit")} incomplete`, detail: incomplete.map((k) => k.assetTag).join(", "), fix: { label: "Open", tab: "contents" } };
}

/** The places at 85% or more: this bin itself, or each of a place's bins. */
function fullPlaces(i: LocationHealthInput): { name: string; fill: number }[] {
  const places: { name: string; fill: number | null }[] = i.isBin ? [{ name: "This bin", fill: i.fill }] : i.children.map((b) => ({ name: b.name, fill: b.fill }));
  return places.filter((p): p is { name: string; fill: number } => p.fill != null && p.fill >= 85);
}

/** The headline and lead over the rows: `Needs attention · 2 of 4 checks clear`. */
export function locationHeadline(rows: LocationHealthRow[]): { head: string; lead: string; blocked: boolean } {
  const clear = rows.filter((r) => r.tone === "pass").length;
  const lead = `${clear} of ${rows.length} checks clear`;
  if (rows.some((r) => r.tone === "error")) return { head: "Needs attention", lead, blocked: true };
  if (rows.some((r) => r.tone === "warn" || r.tone === "unknown")) return { head: "Nearly tidy", lead, blocked: false };
  return { head: "All tidy", lead, blocked: false };
}

// ─── Contents ────────────────────────────────────────────────────────────

type ContentsKind = "asset" | "bulk" | "kit";

export interface ContentsItem {
  id: string;
  kind: ContentsKind;
  assetTag: string;
  /** Model name, or the kit's own name. */
  name: string;
  status: string;
  /** The bin it sits in (null = stored directly in this place). */
  binId: string | null;
  binName: string | null;
  /** The kit (case) a unit sits in. */
  inCase: { id: string; assetTag: string } | null;
  /** The job a unit is out on now. */
  job: { id: string; number: string; name: string } | null;
}

const CONTENTS_SEGMENTS = [
  { key: "all", label: "All" },
  { key: "asset", label: "Serialised" },
  { key: "bulk", label: "Bulk" },
  { key: "kit", label: "Kits" },
  /** Stored directly in the place, in no bin (a place with bins only). */
  { key: "nobin", label: "No bin" },
] as const;
export type ContentsSegmentKey = (typeof CONTENTS_SEGMENTS)[number]["key"];

/** The segments a place offers: `No bin` only means something where there are bins. */
export function contentsSegmentsFor(hasBins: boolean): (typeof CONTENTS_SEGMENTS)[number][] {
  return CONTENTS_SEGMENTS.filter((s) => s.key !== "nobin" || hasBins);
}

export function inContentsSegment(i: ContentsItem, seg: ContentsSegmentKey): boolean {
  if (seg === "nobin") return i.binId == null;
  return seg === "all" || i.kind === seg;
}

function matchesContentsSearch(i: ContentsItem, q: string): boolean {
  const s = q.trim().toLowerCase();
  return s === "" || `${i.assetTag} ${i.name} ${i.binName ?? ""} ${i.inCase?.assetTag ?? ""}`.toLowerCase().includes(s);
}

/** The Contents list, tag order, filtered by segment, an optional bin (`""` = no bin) and search. */
export function contentsList(items: ContentsItem[], seg: ContentsSegmentKey, q: string, bin?: string | null): ContentsItem[] {
  const inBin = (i: ContentsItem) => bin == null || (bin === "" ? i.binId == null : i.binId === bin);
  return items.filter((i) => inContentsSegment(i, seg) && inBin(i) && matchesContentsSearch(i, q)).sort((a, b) => (a.assetTag < b.assetTag ? -1 : a.assetTag > b.assetTag ? 1 : 0));
}

type Placed = { binId?: string | null; binName?: string | null };
/** The location's detail read as one Contents list: serialised, bulk and kits stored here AND in its bins. */
export function contentsOf(d: {
  assets: (Placed & { id: string; assetTag: string; status: string; model?: { name?: string } | null; inCase?: ContentsItem["inCase"]; job?: ContentsItem["job"] })[];
  bulkAssets: (Placed & { id: string; assetTag: string; status: string; model?: { name?: string } | null })[];
  kits: (Placed & { id: string; assetTag: string; name: string; status: string })[];
}): ContentsItem[] {
  const place = (p: Placed) => ({ binId: p.binId ?? null, binName: p.binName ?? null });
  return [
    ...d.assets.map((a) => ({ id: a.id, kind: "asset" as const, assetTag: a.assetTag, name: a.model?.name ?? "", status: a.status, ...place(a), inCase: a.inCase ?? null, job: a.job ?? null })),
    ...d.bulkAssets.map((a) => ({ id: a.id, kind: "bulk" as const, assetTag: a.assetTag, name: a.model?.name ?? "", status: a.status, ...place(a), inCase: null, job: null })),
    ...d.kits.map((k) => ({ id: k.id, kind: "kit" as const, assetTag: k.assetTag, name: k.name, status: k.status, ...place(k), inCase: null, job: null })),
  ];
}
