import { v, ConvexError } from "convex/values";
import { query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgReadFor } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { liveRows } from "./lib/versionScope";
import { floorCounts, isFloorLeaf } from "./lib/warehouseStage";
import { computeModelAvailability, findAssetConflict, loadModelAvailabilityBundle } from "./lib/availabilityCore";
import { getProjectWindow } from "./lib/projectWindow";
import { ReadBudget } from "./lib/readBudget";
import { findByScanTag } from "./lib/scanTagRead";
import { activityFromUnits, unitsFor, type Activity } from "./lib/scanActivity";
import { safeTag } from "./scanLookup";
import {
  accessoriesByParent, assetScanBlock, checkoutLineFor, doneOf, leftToPick, mostCommon, nearestFirst, placeLabel, scanBlockWords,
  type Place, type ScanBlock,
} from "./lib/smartScan";

/**
 * The smart scanner's ONE scan lookup (FEATUREDOCS/12 "Smart scanner"). What the live card over the camera
 * says about a scanned tag on a job: the verdict (pack · already · not on this job · blocked · a case · …),
 * the job's pick progress, the next lines to grab nearest first, same-model swaps for a blocked unit, and
 * whether the scanned model is short for the job's dates.
 *
 * It is a READ model only. Every write still goes through the warehouse job page's one scan pipeline
 * (`useWarehouseScan` → the stage's own action); this query never decides what a scan DID, only what the
 * card says about the tag now. Args carry no clock, so the subscription settles (CLAUDE.md).
 *
 * Bounded: one `ReadBudget` covers every per-row read (places, units, swap candidates); a cut sets
 * `truncated` and leaves the fact absent (`null` place), never a guess. Every `by_cuid` / `by_modelId` /
 * `by_containerId` read is org-checked.
 */

export const agentOps: AgentOpsAnnotations = {
  lookup: {
    summary:
      "Smart scanner card for a scanned tag on a job: the verdict (pack, already packed/out, not on this job, blocked with same-model swaps, a case's contents, deploy/return), the job's pick progress, the next lines to pick nearest first and whether the scanned model is short.",
    danger: "low",
    mcpTier: 2,
  },
};

const READ_BUDGET = 1500;
const MAX_PICK_LIST = 60;
const MAX_PLACED_LINES = 25;
const MAX_PICK_ACCESSORIES = 80;
const NEXT_UP = 3;
const MAX_SWAPS = 3;
const MAX_SWAP_CANDIDATES = 8;
const MAX_CASE_UNITS = 200;

export type SmartScanMode = "pick" | "loadout" | "returns" | "lookup";

export interface Swap { assetId: string; tag: string; place: string | null }
/** One accessory of a pick row (an ACCESSORY child line), so the packer sees what goes with the item. */
export interface PickAccessory { lineItemId: string; name: string; done: number; of: number }
export interface PickRow { lineItemId: string; name: string; place: string | null; done: number; of: number; accessories?: PickAccessory[] }
export interface CaseRow { lineItemId: string; name: string; packed: number; of: number; tags: string[] }

export type SmartVerdict =
  | { kind: "unknown" }
  | { kind: "pack"; lineItemId: string; lineName: string; done: number; of: number }
  | { kind: "already"; state: "packed" | "out" | "back"; lineItemId: string; lineName: string; caseLabel: string | null; done: number; of: number }
  | { kind: "not_on_job"; reason: "model" | "full"; asks: string | null; suggestion: (Swap & { modelName: string }) | null }
  | { kind: "blocked"; block: ScanBlock; words: string; wanted: boolean; swaps: Swap[] }
  | { kind: "guard"; guard: "kit_member" | "accessory"; parentTag: string | null }
  | { kind: "kit"; onJob: boolean; lineItemId: string | null }
  | { kind: "case"; containerId: string; label: string; sealed: boolean; packed: number; expected: number; rows: CaseRow[] }
  | { kind: "deploy"; lineName: string }
  | { kind: "not_ready"; lineName: string }
  | { kind: "return"; lineName: string }
  | { kind: "info"; activity: Activity[] };

export interface SmartScanResult {
  identity: { tag: string; name: string; kind: "asset" | "bulk" | "kit" | "case" | "unknown"; place: string | null } | null;
  verdict: SmartVerdict;
  progress: { packed: number; total: number; out: number; back: number; cases: number; toPickLines: number };
  nextUp: PickRow[];
  pickList: PickRow[];
  short: { modelName: string; by: number } | null;
  truncated: boolean;
}

type Line = Doc<"projectLineItems">;

type StockTable = "assets" | "bulkAssets" | "kits";
/** One point read per stock table (`by_cuid` is global: the caller org-checks). */
const STOCK_BY_CUID: { [T in StockTable]: (ctx: QueryCtx, id: string) => Promise<Doc<T> | null> } = {
  assets: (ctx, id) => ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).first(),
  bulkAssets: (ctx, id) => ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", id)).first(),
  kits: (ctx, id) => ctx.db.query("kits").withIndex("by_cuid", (q) => q.eq("id", id)).first(),
};

/** Per-call caches over the global indexes, every row org-checked, drawn from one budget. */
class Reader {
  private places = new Map<string, Place | null>();
  private models = new Map<string, Doc<"models"> | null>();
  constructor(private ctx: QueryCtx, private orgId: string, readonly budget: ReadBudget) {}

  async place(id: string | null | undefined): Promise<void> {
    if (!id || this.places.has(id)) return;
    if (!this.budget.take(1)) return;
    const loc = await this.ctx.db.query("locations").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    const p = loc && loc.organizationId === this.orgId ? { id: loc.id, name: loc.name, parentId: loc.parentId ?? null } : null;
    this.places.set(id, p);
    if (p?.parentId) await this.place(p.parentId);
  }

  get placeMap(): ReadonlyMap<string, Place> {
    const m = new Map<string, Place>();
    for (const [k, p] of this.places) if (p) m.set(k, p);
    return m;
  }

  async label(id: string | null | undefined): Promise<string | null> {
    await this.place(id);
    return placeLabel(id, this.placeMap);
  }

  async model(id: string | null | undefined): Promise<Doc<"models"> | null> {
    if (!id) return null;
    if (this.models.has(id)) return this.models.get(id) ?? null;
    if (!this.budget.take(1)) return null;
    const m = await this.ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    const ok = m && m.organizationId === this.orgId ? m : null;
    this.models.set(id, ok);
    return ok;
  }

  async byCuid<T extends StockTable>(table: T, id: string | null | undefined): Promise<Doc<T> | null> {
    if (!id || !this.budget.take(1)) return null;
    const read: (ctx: QueryCtx, id: string) => Promise<Doc<T> | null> = STOCK_BY_CUID[table];
    const row = await read(this.ctx, id);
    return row && row.organizationId === this.orgId ? row : null;
  }
}

async function lineName(r: Reader, line: Line): Promise<string> {
  if (line.kitId) {
    const kit = await r.byCuid("kits", line.kitId);
    if (kit) return kit.name;
  }
  const model = await r.model(line.modelId);
  return model?.name ?? line.description ?? "Item";
}

/** Everything one lookup reads once and every rule below shares. */
interface Scan {
  ctx: QueryCtx;
  r: Reader;
  orgId: string;
  project: Doc<"projects">;
  lines: Line[];
  lineIds: ReadonlySet<string>;
  caseLabels: ReadonlyMap<string, string>;
}

const NOT_ON_JOB: SmartVerdict = { kind: "not_on_job", reason: "model", asks: null, suggestion: null };
const isLive = (l: Line) => !l.isKitChild && l.status !== "CANCELLED";

/** Where most free units of a model live (its own stock rows, bounded). */
async function modelPlaceId(s: Scan, modelId: string): Promise<string | null> {
  const want = s.r.budget.take(40);
  if (!want) return null;
  const [assets, bulks] = await Promise.all([
    s.ctx.db.query("assets").withIndex("by_modelId", (q) => q.eq("modelId", modelId)).take(Math.ceil(want / 2)),
    s.ctx.db.query("bulkAssets").withIndex("by_modelId", (q) => q.eq("modelId", modelId)).take(Math.max(1, Math.floor(want / 2))),
  ]);
  const free = assets.filter((a) => a.organizationId === s.orgId && a.isActive !== false && a.status === "AVAILABLE");
  const ours = bulks.filter((b) => b.organizationId === s.orgId && b.isActive !== false);
  return mostCommon([...free.map((a) => a.locationId), ...ours.map((b) => b.locationId)]);
}

/** Where a line's gear sits: its own unit or bin, its kit, else where most free units of its model live. */
async function linePlaceId(s: Scan, line: Line): Promise<string | null> {
  const own = line.assetId ? await s.r.byCuid("assets", line.assetId)
    : line.bulkAssetId ? await s.r.byCuid("bulkAssets", line.bulkAssetId)
    : line.kitId ? await s.r.byCuid("kits", line.kitId) : undefined;
  if (own !== undefined) return own?.locationId ?? null;
  return line.modelId ? modelPlaceId(s, line.modelId) : null;
}

async function newestTestTag(ctx: QueryCtx, orgId: string, assetId: string) {
  const rows = await ctx.db
    .query("testTagAssets")
    .withIndex("by_organizationId_assetId", (q) => q.eq("organizationId", orgId).eq("assetId", assetId))
    .take(5);
  return rows.filter((t) => t.isActive !== false).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0] ?? null;
}

/** "#2341 Hilton gala" when a dated booking on another job overlaps this one, else null. */
async function outElsewhere(s: Scan, assetId: string): Promise<string | null> {
  const w = getProjectWindow(s.project);
  if (w.start == null || w.end == null) return null;
  const other = await findAssetConflict(s.ctx, { assetId, orgId: s.orgId, excludeProjectId: s.project.id, rentalStart: w.start, rentalEnd: w.end });
  return other ? `#${other.projectNumber} ${other.name}` : null;
}

/** A candidate unit is free to go instead: on no job at all, and not blocked. */
async function freeToSwap(s: Scan, a: Doc<"assets">): Promise<boolean> {
  const [units, tt, elsewhere] = await Promise.all([
    unitsFor(s.ctx, s.orgId, "assetId", a.id),
    newestTestTag(s.ctx, s.orgId, a.id),
    outElsewhere(s, a.id),
  ]);
  // Any live unit row means it is already on a job (this one or another).
  return units.length === 0 && !assetScanBlock(a, tt, elsewhere);
}

/** Up to `limit` free units of `modelId` that could go instead, nearest to `here` first. */
async function swapsFor(s: Scan, modelId: string, excludeAssetId: string | null, here: string | null, limit: number): Promise<Swap[]> {
  if (!s.r.budget.take(30)) return [];
  const bundle = await loadModelAvailabilityBundle(s.ctx, modelId, s.orgId);
  const pool = bundle.activeAssets.filter((a) => a.id !== excludeAssetId && a.status === "AVAILABLE" && !a.kitId && !a.parentAssetId);
  for (const a of pool.slice(0, 40)) await s.r.place(a.locationId);
  const ordered = nearestFirst(pool.map((a) => ({ a, locationId: a.locationId ?? null })), here, s.r.placeMap);
  const out: Swap[] = [];
  for (const { a } of ordered.slice(0, MAX_SWAP_CANDIDATES)) {
    if (out.length >= limit || !s.r.budget.take(8)) break;
    if (await freeToSwap(s, a)) out.push({ assetId: a.id, tag: a.assetTag, place: placeLabel(a.locationId, s.r.placeMap) });
  }
  return out;
}

/** The scanned unit's row on THIS job (live statuses and returned), if any, with its line. */
async function unitOnJob(s: Scan, field: "assetId" | "bulkAssetId", id: string) {
  const rows = await s.ctx.db
    .query("projectLineItemUnits")
    .withIndex(field === "assetId" ? "by_assetId" : "by_bulkAssetId", (q) => q.eq(field, id))
    .take(50);
  const unit = rows.find((u) => u.organizationId === s.orgId && s.lineIds.has(u.lineItemId) && u.status !== "CANCELLED");
  const line = unit ? s.lines.find((l) => l.id === unit.lineItemId) : undefined;
  return unit && line ? { unit, line } : null;
}

type UnitState = "packed" | "out" | "back" | "to_pick";
function unitState(u: Doc<"projectLineItemUnits">): UnitState {
  if (u.status === "RETURNED" || u.returnedAt) return "back";
  if (u.status === "CHECKED_OUT") return "out";
  if (u.containerId || u.status === "PREPPED" || u.prepStatus === "PACKED") return "packed";
  return "to_pick";
}

/** Units packed into a case, per line, with the serial tags among them. */
async function unitsByLine(s: Scan, containerId: string) {
  const units = (await s.ctx.db.query("projectLineItemUnits").withIndex("by_containerId", (q) => q.eq("containerId", containerId)).take(MAX_CASE_UNITS))
    .filter((u) => u.organizationId === s.orgId && u.status !== "CANCELLED");
  const byLine = new Map<string, { packed: number; tags: string[] }>();
  for (const u of units) {
    const row = byLine.get(u.lineItemId) ?? { packed: 0, tags: [] };
    row.packed += u.quantity ?? 1;
    const a = u.assetId ? await s.r.byCuid("assets", u.assetId) : null;
    if (a) row.tags.push(a.assetTag);
    byLine.set(u.lineItemId, row);
  }
  return byLine;
}

/** A scanned case: what is planned into it and what is in it, and what is still missing. */
async function caseCard(s: Scan, c: Doc<"projectContainers">): Promise<SmartVerdict> {
  const byLine = await unitsByLine(s, c.id);
  const planned = s.lines.filter((l) => l.plannedContainerId === c.id && l.status !== "CANCELLED").map((l) => l.id);
  const rows: CaseRow[] = [];
  for (const id of new Set([...planned, ...byLine.keys()])) {
    const line = s.lines.find((l) => l.id === id);
    if (!line) continue;
    const got = byLine.get(id) ?? { packed: 0, tags: [] };
    const of = line.plannedContainerId === c.id ? Math.max(line.quantity ?? 0, got.packed) : got.packed;
    rows.push({ lineItemId: id, name: await lineName(s.r, line), packed: got.packed, of, tags: got.tags });
  }
  return {
    kind: "case", containerId: c.id, label: c.label, sealed: c.sealedAt != null,
    packed: rows.reduce((n, x) => n + Math.min(x.packed, x.of), 0),
    expected: rows.reduce((n, x) => n + x.of, 0),
    rows,
  };
}

type Resolved = { identity: SmartScanResult["identity"]; verdict: SmartVerdict; here: string | null; modelId: string | null };
const UNKNOWN: Resolved = { identity: null, verdict: { kind: "unknown" }, here: null, modelId: null };

async function byTag<T extends StockTable>(s: Scan, table: T, tag: string): Promise<Doc<T> | null> {
  return findByScanTag(s.ctx, table, s.orgId, tag);
}

/** What the tag is (case → unit → bin → kit), and the verdict for it in this mode. */
async function resolveTag(s: Scan, containers: Doc<"projectContainers">[], tag: string | null, mode: SmartScanMode): Promise<Resolved> {
  if (!tag) return UNKNOWN;
  const asset = await byTag(s, "assets", tag);
  const bulk = asset ? null : await byTag(s, "bulkAssets", tag);
  const box = containers.find((c) => (asset && c.assetId === asset.id) || (bulk && c.bulkAssetId === bulk.id));
  if (box) return { identity: { tag, name: box.label, kind: "case", place: null }, verdict: await caseCard(s, box), here: null, modelId: null };
  if (asset) return resolveAsset(s, asset, mode);
  if (bulk) return resolveBulk(s, bulk, mode);
  const kit = await byTag(s, "kits", tag);
  if (kit) return resolveKit(s, kit);
  return { ...UNKNOWN, identity: { tag, name: tag, kind: "unknown", place: null } };
}

async function resolveAsset(s: Scan, asset: Doc<"assets">, mode: SmartScanMode): Promise<Resolved> {
  const here = asset.locationId ?? null;
  const name = asset.customName ?? (await s.r.model(asset.modelId))?.name ?? asset.assetTag;
  const identity = { tag: asset.assetTag, name, kind: "asset" as const, place: await s.r.label(here) };
  return { identity, verdict: await assetVerdict(s, asset, mode), here, modelId: asset.modelId };
}

async function resolveBulk(s: Scan, bulk: Doc<"bulkAssets">, mode: SmartScanMode): Promise<Resolved> {
  const here = bulk.locationId ?? null;
  const name = (await s.r.model(bulk.modelId))?.name ?? bulk.assetTag;
  const identity = { tag: bulk.assetTag, name, kind: "bulk" as const, place: await s.r.label(here) };
  return { identity, verdict: await bulkVerdict(s, bulk, mode), here, modelId: bulk.modelId };
}

async function resolveKit(s: Scan, kit: Doc<"kits">): Promise<Resolved> {
  const here = kit.locationId ?? null;
  const line = s.lines.find((l) => l.kitId === kit.id && isLive(l));
  return {
    identity: { tag: kit.assetTag, name: kit.name, kind: "kit", place: await s.r.label(here) },
    verdict: { kind: "kit", onJob: line != null, lineItemId: line?.id ?? null }, here, modelId: null,
  };
}

type PlacedRow = PickRow & { locationId: string | null };
const stripPlace = (row: PlacedRow): PickRow => ({
  lineItemId: row.lineItemId, name: row.name, place: row.place, done: row.done, of: row.of,
  ...(row.accessories ? { accessories: row.accessories } : {}),
});

async function accessoryRows(r: Reader, children: readonly Line[] | undefined): Promise<PickAccessory[] | undefined> {
  if (!children?.length) return undefined;
  const sorted = [...children].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const out: PickAccessory[] = [];
  for (const c of sorted) out.push({ lineItemId: c.id, name: await lineName(r, c), done: doneOf(c), of: c.quantity ?? 0 });
  return out;
}

/** Extras of a line that is not a pick row itself (a kit's extras): one row named for the kit, its extras under it. */
async function wrapperExtras(s: Scan, left: ReadonlyMap<string, Line[]>): Promise<PlacedRow[]> {
  const rows: PlacedRow[] = [];
  for (const [parentId, children] of left) {
    const parent = s.lines.find((l) => l.id === parentId);
    if (!parent || parent.status === "CANCELLED") continue;
    const own = await accessoryRows(s.r, children);
    const done = own?.reduce((n, a) => n + a.done, 0) ?? 0;
    const of = own?.reduce((n, a) => n + a.of, 0) ?? 0;
    rows.push({ lineItemId: `${parentId}:extras`, name: `${await lineName(s.r, parent)} extras`, place: null, locationId: null, done, of, accessories: own });
  }
  return rows;
}

/** The job's pick list (leaf gear lines) with places for the ones still to pick, bounded. */
async function pickRows(s: Scan): Promise<PlacedRow[]> {
  const wrappers = new Set(s.lines.filter((l) => l.parentLineItemId && l.childKind !== "ACCESSORY").map((l) => l.parentLineItemId!));
  const leaves = s.lines
    .filter((l) => isFloorLeaf(l, wrappers))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .slice(0, MAX_PICK_LIST);
  const placed = new Set(leaves.filter((l) => leftToPick(l) > 0).slice(0, MAX_PLACED_LINES).map((l) => l.id));
  const accessories = accessoriesByParent(s.lines, MAX_PICK_ACCESSORIES);
  const rows: PlacedRow[] = [];
  for (const line of leaves) {
    const locationId = placed.has(line.id) ? await linePlaceId(s, line) : null;
    const own = await accessoryRows(s.r, accessories.get(line.id));
    rows.push({ lineItemId: line.id, name: await lineName(s.r, line), place: await s.r.label(locationId), locationId, done: doneOf(line), of: line.quantity ?? 0, ...(own ? { accessories: own } : {}) });
    accessories.delete(line.id);
  }
  return [...rows, ...(await wrapperExtras(s, accessories))];
}

/** Short for the job's dates: the scanned model only (one availability bundle per scan). */
async function shortFor(s: Scan, modelId: string | null): Promise<SmartScanResult["short"]> {
  if (!modelId || !s.lines.some((l) => l.modelId === modelId && l.status !== "CANCELLED") || !s.r.budget.take(50)) return null;
  const bundle = await loadModelAvailabilityBundle(s.ctx, modelId, s.orgId);
  const w = getProjectWindow(s.project);
  const a = computeModelAvailability(bundle, { rentalStart: w.start, rentalEnd: w.end, excludeProjectId: s.project.id });
  const by = a.booked - a.effectiveStock;
  return by > 0 && bundle.model ? { modelName: bundle.model.name, by } : null;
}

export const lookup = query({
  args: {
    orgId: v.string(),
    projectId: v.string(),
    value: v.string(),
    mode: v.union(v.literal("pick"), v.literal("loadout"), v.literal("returns"), v.literal("lookup")),
  },
  handler: async (ctx, { orgId, projectId, value, mode }): Promise<SmartScanResult> => {
    await requireOrgReadFor(ctx, orgId, "warehouse");
    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
    if (!project || project.organizationId !== orgId || project.isTemplate) throw new ConvexError("Project not found");

    const budget = new ReadBudget(READ_BUDGET);
    const [lines, containers] = await Promise.all([liveRows(ctx, project, "projectLineItems"), liveRows(ctx, project, "projectContainers")]);
    const s: Scan = {
      ctx, r: new Reader(ctx, orgId, budget), orgId, project, lines,
      lineIds: new Set(lines.map((l) => l.id)), caseLabels: new Map(containers.map((c) => [c.id, c.label])),
    };
    const counts = floorCounts(lines);
    const progress = { packed: counts.packed, total: counts.items, out: counts.out, back: counts.back, cases: containers.length, toPickLines: counts.linesToPick };
    const { identity, verdict, here, modelId } = await resolveTag(s, containers, safeTag(value), mode);
    const rows = await pickRows(s);
    const nextUp = nearestFirst(rows.filter((p) => p.done < p.of), here, s.r.placeMap).slice(0, NEXT_UP).map(stripPlace);
    const short = await shortFor(s, modelId);
    return { identity, verdict, progress, nextUp, pickList: rows.map(stripPlace), short, truncated: budget.truncated };
  },
});

const activityFor = async (s: Scan, field: "assetId" | "bulkAssetId", id: string): Promise<SmartVerdict> =>
  ({ kind: "info", activity: await activityFromUnits(s.ctx, s.orgId, await unitsFor(s.ctx, s.orgId, field, id)) });

function already(s: Scan, unit: Doc<"projectLineItemUnits">, line: Line, name: string, state: UnitState): SmartVerdict {
  return {
    kind: "already", state: state === "to_pick" ? "packed" : state, lineItemId: line.id, lineName: name,
    caseLabel: unit.containerId ? s.caseLabels.get(unit.containerId) ?? null : null, done: doneOf(line), of: line.quantity ?? 0,
  };
}

/** A unit that is already on this job, by mode: Load out deploys a packed one, Returns receives an out one. */
function onJobVerdict(s: Scan, hit: { unit: Doc<"projectLineItemUnits">; line: Line }, name: string, mode: SmartScanMode): SmartVerdict | null {
  const state = unitState(hit.unit);
  if (mode === "loadout" && state === "packed") return { kind: "deploy", lineName: name };
  if (mode === "loadout" && state === "to_pick") return { kind: "not_ready", lineName: name };
  if (mode === "returns" && state === "out") return { kind: "return", lineName: name };
  if (mode === "pick" && state === "to_pick") return null;
  return already(s, hit.unit, hit.line, name, state);
}

async function guardVerdict(s: Scan, asset: Doc<"assets">): Promise<SmartVerdict | null> {
  if (asset.kitId) return { kind: "guard", guard: "kit_member", parentTag: (await s.r.byCuid("kits", asset.kitId))?.assetTag ?? null };
  if (asset.parentAssetId) return { kind: "guard", guard: "accessory", parentTag: (await s.r.byCuid("assets", asset.parentAssetId))?.assetTag ?? null };
  return null;
}

async function assetVerdict(s: Scan, asset: Doc<"assets">, mode: SmartScanMode): Promise<SmartVerdict> {
  if (mode === "lookup") return activityFor(s, "assetId", asset.id);
  const guard = await guardVerdict(s, asset);
  if (guard) return guard;
  const hit = await unitOnJob(s, "assetId", asset.id);
  const onJob = hit ? onJobVerdict(s, hit, await lineName(s.r, hit.line), mode) : null;
  if (onJob) return onJob;
  if (mode === "returns") return activityFor(s, "assetId", asset.id);
  if (mode === "loadout") return NOT_ON_JOB;
  return pickVerdict(s, asset);
}

/** To pick: blocked (with swaps), pack, the job already has enough, or not on this job. */
async function pickVerdict(s: Scan, asset: Doc<"assets">): Promise<SmartVerdict> {
  const ofModel = s.lines.filter((l) => l.modelId === asset.modelId && isLive(l));
  const wanted = ofModel.some((l) => leftToPick(l) > 0);
  const [tt, elsewhere] = await Promise.all([newestTestTag(s.ctx, s.orgId, asset.id), outElsewhere(s, asset.id)]);
  const block = assetScanBlock(asset, tt, elsewhere);
  if (block) {
    const swaps = wanted ? await swapsFor(s, asset.modelId, asset.id, asset.locationId ?? null, MAX_SWAPS) : [];
    return { kind: "blocked", block, words: scanBlockWords(block), wanted, swaps };
  }
  const target = checkoutLineFor(s.lines, asset.modelId, "serialized");
  if (target && leftToPick(target) > 0) {
    return { kind: "pack", lineItemId: target.id, lineName: await lineName(s.r, target), done: doneOf(target), of: target.quantity ?? 0 };
  }
  if (ofModel.length > 0) return { kind: "not_on_job", reason: "full", asks: null, suggestion: null };
  return notOnJob(s, asset.modelId, asset.locationId ?? null);
}

async function bulkVerdict(s: Scan, bulk: Doc<"bulkAssets">, mode: SmartScanMode): Promise<SmartVerdict> {
  if (mode === "lookup" || mode === "returns") return bulkReturnVerdict(s, bulk, mode);
  const line = checkoutLineFor(s.lines, bulk.modelId, "bulk");
  if (!line) return mode === "pick" ? notOnJob(s, bulk.modelId, bulk.locationId ?? null) : NOT_ON_JOB;
  return bulkLineVerdict(line, await lineName(s.r, line), mode);
}

function bulkLineVerdict(line: Line, name: string, mode: SmartScanMode): SmartVerdict {
  const left = leftToPick(line) > 0;
  const counts = { lineItemId: line.id, lineName: name, done: doneOf(line), of: line.quantity ?? 0 };
  if (mode === "loadout") return left ? { kind: "not_ready", lineName: name } : { kind: "deploy", lineName: name };
  return left ? { kind: "pack", ...counts } : { kind: "already", state: "packed", caseLabel: null, ...counts };
}

async function bulkReturnVerdict(s: Scan, bulk: Doc<"bulkAssets">, mode: SmartScanMode): Promise<SmartVerdict> {
  const hit = mode === "returns" ? await unitOnJob(s, "bulkAssetId", bulk.id) : null;
  if (hit && unitState(hit.unit) === "out") return { kind: "return", lineName: await lineName(s.r, hit.line) };
  return activityFor(s, "bulkAssetId", bulk.id);
}

/** The first line still to pick whose model shares the scanned model's category. */
async function sameCategoryAsk(s: Scan, categoryId: string): Promise<Line | null> {
  for (const l of s.lines) {
    if (!l.modelId || !isLive(l) || leftToPick(l) === 0) continue;
    if ((await s.r.model(l.modelId))?.categoryId === categoryId) return l;
  }
  return null;
}

/** Not on this job: what the job asks for in the same category, and the nearest free unit of it. */
async function notOnJob(s: Scan, modelId: string, here: string | null): Promise<SmartVerdict> {
  const categoryId = (await s.r.model(modelId))?.categoryId;
  const asks = categoryId ? await sameCategoryAsk(s, categoryId) : null;
  const askModel = asks?.modelId ? await s.r.model(asks.modelId) : null;
  if (!askModel) return NOT_ON_JOB;
  const [swap] = await swapsFor(s, askModel.id, null, here, 1);
  return { kind: "not_on_job", reason: "model", asks: askModel.name, suggestion: swap ? { ...swap, modelName: askModel.name } : null };
}
