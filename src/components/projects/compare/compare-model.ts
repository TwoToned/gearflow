import { formatCurrency } from "@/lib/formatters";
import type { CompareSide, ProjectVersionSummary } from "@/components/projects/project-version-context";

/**
 * The Compare sheet's pure parts (Project Versioning v2 Phase 5b, #1232;
 * re-hosted as a sheet by UX Phase 8, D20). Everything here READS the output of
 * `versionsRead.compareVersions` (the alignment and bridge math live in
 * `convex/lib/versionCompare.ts`); nothing re-derives a diff (R-3.1).
 */

type RowSnapshot = {
  id: string;
  label: string;
  quantity: number | null;
  unitPrice: number | null;
  discount: number | null;
  lineTotal: number;
  status?: string;
};

export type CompareRow = {
  key: string;
  kind: "line" | "group" | "service";
  state: "unchanged" | "changed" | "added" | "removed" | "moved";
  categoryLabel?: string;
  movedFromCategoryLabel?: string;
  alsoRepriced?: boolean;
  a: RowSnapshot | null;
  b: RowSnapshot | null;
};

type BridgeSegment ={ key: string; state: string; label: string; detail?: string; amount: number; rowKeys: string[] };

export type CompareData = {
  a: { label: string; totals: { total: number } };
  b: { label: string; totals: { total: number } };
  rows: CompareRow[] | null;
  bridge: { totalA: number; totalB: number; segments: BridgeSegment[] };
  planFieldChanges: { field: string }[] | null;
  /** Lines planned into a different case in the two versions (unpriced); null for a sent-quote side. */
  packingPlanLineCount: number | null;
  /** Lines effectively Internal (never billed) on each side; null for a sent-quote side, absent when none. */
  internalLineCount?: { a: number; b: number } | null;
};

/** The muted `Internal · n lines` row's count text: `n lines`, or `a → b lines` when the sides differ; null = no row. */
export function internalRowText(c: { a: number; b: number } | null | undefined): string | null {
  if (!c || (c.a === 0 && c.b === 0)) return null;
  return c.a === c.b ? pluralize(c.a, "line") : `${c.a} \u2192 ${c.b} ${c.b === 1 ? "line" : "lines"}`;
}

export function money(n: number): string {
  return formatCurrency(n);
}

export function signedMoney(n: number): string {
  return `${n >= 0 ? "+" : "−"}${money(Math.abs(n))}`;
}

export function pluralize(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

export function shortLabel(label: string): string {
  return label.split(" ·")[0];
}

type CompareQueryArg = { kind: "version"; versionId: string } | { kind: "quoteSnapshot"; quoteId: string };

/** Resolves a `CompareSide` (a version NUMBER, live, or a quote snapshot) into
 *  the query's own arg shape. `null` while the referenced version can't be
 *  resolved (still loading, or stale after the list changed): the caller skips
 *  the query rather than sending a bad id. */
export function resolveSideArg(
  side: CompareSide,
  versions: ProjectVersionSummary[],
  liveVersion: ProjectVersionSummary | null,
): CompareQueryArg | null {
  if (side.kind === "quoteSnapshot") return { kind: "quoteSnapshot", quoteId: side.quoteId };
  const target = side.number == null ? liveVersion : (versions.find((v) => v.number === side.number) ?? null);
  return target ? { kind: "version", versionId: target.id } : null;
}

export function compareQueryArgs(orgId: string, projectId: string, argA: CompareQueryArg | null, argB: CompareQueryArg | null) {
  if (!argA || !argB) return "skip" as const;
  return { organizationId: orgId, projectId, a: argA, b: argB };
}

export function sideDisplayLabel(side: CompareSide, versions: ProjectVersionSummary[], liveVersion: ProjectVersionSummary | null): string {
  if (side.kind === "quoteSnapshot") return side.label;
  const target = side.number == null ? liveVersion : versions.find((v) => v.number === side.number);
  if (!target) return "…";
  return `v${target.number}${target.isLive ? " · Live" : ""}${target.label ? ` · ${target.label}` : ""}`;
}

type ChangeEntry ={ key: string; title: string; detail: string; amount: number };
export type ChangeSection = { key: "added" | "removed" | "changed" | "services"; title: string; entries: ChangeEntry[] };

function priceDetail(s: RowSnapshot): string {
  if (s.quantity == null) return "flat price";
  return s.unitPrice == null ? `×${s.quantity}` : `×${s.quantity} at ${money(s.unitPrice)}`;
}

function changedDetail(a: RowSnapshot, b: RowSnapshot): string {
  const parts: string[] = [];
  if (a.quantity !== b.quantity) parts.push(`qty ${a.quantity ?? "—"} → ${b.quantity ?? "—"}`);
  if (a.unitPrice !== b.unitPrice) parts.push(`${a.unitPrice == null ? "—" : money(a.unitPrice)} → ${b.unitPrice == null ? "—" : money(b.unitPrice)}`);
  if (a.discount !== b.discount) parts.push("discount changed");
  if (a.status !== b.status) parts.push("status changed");
  return parts.join(" · ") || "price changed";
}

function entryFor(r: CompareRow): ChangeEntry {
  const title = (r.b ?? r.a)?.label ?? "Item";
  const service = r.kind === "service";
  if (r.state === "added" && r.b) return { key: r.key, title, detail: service ? "added" : priceDetail(r.b), amount: r.b.lineTotal };
  if (r.state === "removed" && r.a) return { key: r.key, title, detail: service ? "removed" : priceDetail(r.a), amount: -r.a.lineTotal };
  if (r.a && r.b) {
    const moved = r.state === "moved" && r.categoryLabel ? `moved to ${r.categoryLabel}` : null;
    const detail = [moved, r.a.lineTotal !== r.b.lineTotal || !moved ? changedDetail(r.a, r.b) : null].filter(Boolean).join(" · ");
    return { key: r.key, title, detail, amount: r.b.lineTotal - r.a.lineTotal };
  }
  return { key: r.key, title, detail: "", amount: 0 };
}

/**
 * The Compare sheet's body (§7b.4): plain Added / Removed / Changed / Services
 * groups, each row a title, one detail line and a signed amount. A pure read
 * of the server's `rows` (R-3.1, no second diff); unchanged rows never appear,
 * and an empty group is absent. A pure move (category only, same price) is
 * Changed with `moved to X` and a zero amount.
 */
export function buildChangeSections(rows: CompareRow[]): ChangeSection[] {
  const sections: ChangeSection[] = [
    { key: "added", title: "Added", entries: [] },
    { key: "removed", title: "Removed", entries: [] },
    { key: "changed", title: "Changed", entries: [] },
    { key: "services", title: "Services", entries: [] },
  ];
  const by = (k: ChangeSection["key"]) => sections.find((s) => s.key === k)!;
  for (const r of rows) {
    if (r.state === "unchanged") continue;
    const target = r.kind === "service" ? "services" : r.state === "added" || r.state === "removed" ? r.state : "changed";
    by(target).entries.push(entryFor(r));
  }
  return sections.filter((s) => s.entries.length > 0);
}

/** `1 line` / `3 lines`, for the `Packing plan · n lines` row. */
export function planRowText(n: number): string {
  return `${pluralize(n, "line")} planned into a different case. Not priced.`;
}

