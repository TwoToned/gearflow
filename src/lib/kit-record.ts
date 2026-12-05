/**
 * The kit record's derived facts and list rules (UX fidelity, §9n). Pure: no React, no Convex.
 * A kit's state comes ONLY from the server's derived `state` (`convex/lib/kitState.ts`): this module
 * never branches on the stored `status === "INCOMPLETE"` itself. A member is Missing when the
 * server's `state.missing` names it; "Present" is simply not being named.
 */
import type { TabStripItem } from "@/components/ui/tab-strip";
import type { ColorIntent } from "@/lib/status-colors";
import { plural } from "@/lib/list-write-toast";
import { kitStatusLabels } from "@/lib/status-labels";

const KIT_TAB_KEYS = ["overview", "contents", "checks", "history", "files"] as const;
export type KitTabKey = (typeof KIT_TAB_KEYS)[number];

const LABELS: Record<KitTabKey, string> = { overview: "Overview", contents: "Contents", checks: "Checks", history: "History", files: "Files" };

/** The tab a `?tab=` value names; unknown lands on Overview. */
export function resolveKitTab(raw: string | null | undefined): KitTabKey {
  const key = (raw ?? "").toLowerCase();
  return KIT_TAB_KEYS.find((k) => k === key) ?? "overview";
}

export function kitTabItems(counts: { contents?: number; checks?: number; files?: number }): TabStripItem[] {
  return KIT_TAB_KEYS.map((value) => {
    const n = value === "overview" || value === "history" ? undefined : counts[value];
    return { value, label: LABELS[value], count: n && n > 0 ? n : undefined };
  });
}

/** One item the server's derived state names; `why: "borrowed"` carries the job holding it. */
export interface KitMissingInput {
  kind: "asset" | "bulk";
  id: string;
  label: string;
  why: string;
  job?: { projectId?: string; projectNumber: string; projectName?: string };
}

export interface KitStateInput {
  key: string;
  missing: KitMissingInput[];
  booking: { projectId: string; projectNumber: string; projectName: string; start: number | null } | null;
  reportedMissing: boolean;
}

const INTENT: Record<string, ColorIntent> = { AVAILABLE: "success", RESERVED: "info", INCOMPLETE: "warning", IN_MAINTENANCE: "warning", CHECKED_OUT: "info", RETIRED: "neutral" };

const hashed = (n: string) => (n.startsWith("#") ? n : `#${n}`);

/** The members out on another job's line (the server's `why: "borrowed"` rows). */
export const borrowedOf = (missing: KitMissingInput[]): KitMissingInput[] => missing.filter((m) => m.why === "borrowed");
/** The members that are genuinely missing (everything but a borrow). */
export const missingOf = (missing: KitMissingInput[]): KitMissingInput[] => missing.filter((m) => m.why !== "borrowed");

/** `On job #2360` for a borrowed item. */
export const onJobWord = (m: KitMissingInput): string => `On job ${hashed(m.job?.projectNumber ?? "")}`.trimEnd();

/** `1 on job #2360` (one job) or `2 on other jobs`; null when nothing is borrowed. */
export function borrowSummary(missing: KitMissingInput[]): string | null {
  const b = borrowedOf(missing);
  if (b.length === 0) return null;
  const jobs = new Set(b.map((m) => m.job?.projectNumber ?? ""));
  return jobs.size === 1 ? `${b.length} on job ${hashed([...jobs][0])}` : `${b.length} on other jobs`;
}

/** The borrow summary, only for an Incomplete kit short by borrows alone (no marker, nothing else missing). */
function borrowOnlySummary(state: KitStateInput | null): string | null {
  if (!state || state.key !== "INCOMPLETE" || state.reportedMissing || missingOf(state.missing).length > 0) return null;
  return borrowSummary(state.missing);
}

/** The header dot-word: the derived state key through the one label table (a kit short only by borrows says where). */
export function kitStatusWord(state: KitStateInput | null, storedStatus: string): { label: string; intent: ColorIntent; outline?: boolean } {
  const key = state?.key ?? storedStatus;
  const summary = borrowOnlySummary(state);
  const base = kitStatusLabels[key] ?? key;
  return { label: summary ? `${base} · ${summary}` : base, intent: INTENT[key] ?? "neutral", ...(key === "RETIRED" ? { outline: true } : {}) };
}

// ─── Health ──────────────────────────────────────────────────────────────

export interface KitHealthRow {
  key: string;
  tone: "error" | "warn" | "unknown" | "pass";
  title: string;
  detail?: string;
  fix?: { label: string; tab?: "contents" | "checks"; verb?: "markComplete" };
}

const ORDER = { error: 0, unknown: 1, warn: 2, pass: 3 } as const;

/**
 * `n of m checks clear` rows, worst first. A missing item blocks (error) while the kit is booked, and
 * warns otherwise; a kit with no recorded condition is `unknown`, never a pass.
 */
export function kitHealth(i: { state: KitStateInput | null; condition: string | null }): KitHealthRow[] {
  const rows = [reportedRow(i.state), missingRow(i.state), borrowedRow(i.state), maintenanceRow(i.state), ...conditionRows(i.condition), wholeRow(i.state)];
  return rows.filter((r): r is KitHealthRow => r != null).sort((a, b) => ORDER[a.tone] - ORDER[b.tone]);
}

function reportedRow(s: KitStateInput | null): KitHealthRow | null {
  if (!s?.reportedMissing || missingOf(s.missing).length > 0) return null;
  return { key: "reported", tone: "error", title: "Reported missing", detail: "a return said something was not back", fix: { label: "Mark complete", verb: "markComplete" } };
}

function missingRow(s: KitStateInput | null): KitHealthRow | null {
  const gone = s ? missingOf(s.missing) : [];
  if (!s || gone.length === 0) return null;
  return {
    key: "missing",
    tone: s.booking ? "error" : "warn",
    title: `${plural(gone.length, "item")} missing: ${gone.map((m) => m.label).join(", ")}`,
    detail: s.booking ? `needed for ${s.booking.projectNumber}` : "since the last check",
    fix: { label: "Open", tab: "contents" },
  };
}

/** A borrowed member warns (the dated clash on a booking owns the block). */
function borrowedRow(s: KitStateInput | null): KitHealthRow | null {
  const b = s ? borrowedOf(s.missing) : [];
  if (b.length === 0) return null;
  return { key: "borrowed", tone: "warn", title: `${plural(b.length, "item")} on other jobs: ${b.map((m) => `${m.label} (${onJobWord(m).replace("On job ", "")})`).join(", ")}`, fix: { label: "Open", tab: "contents" } };
}

function maintenanceRow(s: KitStateInput | null): KitHealthRow | null {
  return s?.key === "IN_MAINTENANCE" ? { key: "maint", tone: "warn", title: "In maintenance", detail: "hidden from availability until it is back" } : null;
}

const WORN = new Set(["FAIR", "POOR", "DAMAGED"]);

function conditionRows(condition: string | null): KitHealthRow[] {
  if (!condition) return [{ key: "condition-unknown", tone: "unknown", title: "Condition not recorded", fix: { label: "Open", tab: "checks" } }];
  return [{ key: "condition", tone: WORN.has(condition) ? "warn" : "pass", title: `Condition ${condition.toLowerCase()}` }];
}

function wholeRow(s: KitStateInput | null): KitHealthRow | null {
  return s && s.missing.length === 0 && !s.reportedMissing ? { key: "whole", tone: "pass", title: "Every item present" } : null;
}

/** `Can't go out` / `Nearly ready` / `Ready to go`, and a retired kit says so. */
export function kitHeadline(rows: KitHealthRow[], retired: boolean): { head: string; lead: string; blocked: boolean } {
  if (retired) return { head: "Retired", lead: "Hidden from the register and every picker. The record is kept.", blocked: false };
  const clear = rows.filter((r) => r.tone === "pass").length;
  const lead = `${clear} of ${rows.length} checks clear`;
  if (rows.some((r) => r.tone === "error")) return { head: "Can't go out", lead, blocked: true };
  if (rows.some((r) => r.tone === "warn" || r.tone === "unknown")) return { head: "Nearly ready", lead, blocked: false };
  return { head: "Ready to go", lead, blocked: false };
}

// ─── Contents ────────────────────────────────────────────────────────────

export interface KitMember {
  /** The membership row id (what a Remove takes for a bulk row). */
  rowId: string;
  /** The asset id (serialised) or bulk asset id (bulk): what `state.missing` names. */
  memberId: string;
  kind: "asset" | "bulk";
  tag: string;
  name: string;
  position: string | null;
  quantity: number | null;
  missing: boolean;
  /** `On job #2360` while the member is borrowed onto another job's line (never also `missing`). */
  onJob: string | null;
}

export function kitMembers(
  d: {
    serializedItems: { id: string; assetId: string; position: string | null; asset: { assetTag: string; model: { name: string } | null } }[];
    bulkItems: { id: string; quantity: number; position: string | null; bulkAsset: { id: string; model: { name: string } | null } }[];
  },
  state: KitStateInput | null,
): KitMember[] {
  const gone = new Set(missingOf(state?.missing ?? []).map((m) => `${m.kind}:${m.id}`));
  const out = new Map(borrowedOf(state?.missing ?? []).map((m) => [`${m.kind}:${m.id}`, onJobWord(m)]));
  return [
    ...d.serializedItems.map((s): KitMember => ({ rowId: s.id, memberId: s.assetId, kind: "asset", tag: s.asset.assetTag, name: s.asset.model?.name ?? "", position: s.position, quantity: null, missing: gone.has(`asset:${s.assetId}`), onJob: out.get(`asset:${s.assetId}`) ?? null })),
    ...d.bulkItems.map((b): KitMember => ({ rowId: b.id, memberId: b.bulkAsset.id, kind: "bulk", tag: b.bulkAsset.model?.name ?? "Bulk stock", name: "", position: b.position, quantity: b.quantity, missing: gone.has(`bulk:${b.bulkAsset.id}`), onJob: out.get(`bulk:${b.bulkAsset.id}`) ?? null })),
  ];
}

export const KIT_SEGMENTS = [
  { key: "all", label: "All" },
  { key: "missing", label: "Missing" },
  { key: "asset", label: "Serialised" },
  { key: "bulk", label: "Bulk" },
] as const;
export type KitSegmentKey = (typeof KIT_SEGMENTS)[number]["key"];

export function inKitSegment(m: KitMember, seg: KitSegmentKey): boolean {
  return seg === "all" ? true : seg === "missing" ? m.missing : m.kind === seg;
}
