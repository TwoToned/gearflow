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
import { activityFromUnits, unitsFor, type Activity } from "./lib/scanActivity";
import { safeTag } from "./scanLookup";
import {
  assetScanBlock, checkoutLineFor, doneOf, leftToPick, mostCommon, nearestFirst, placeLabel, scanBlockWords,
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
const NEXT_UP = 3;
const MAX_SWAPS = 3;
const MAX_SWAP_CANDIDATES = 8;
const MAX_CASE_UNITS = 200;

export type SmartScanMode = "pick" | "loadout" | "returns" | "lookup";

export interface Swap { assetId: string; tag: string; place: string | null }
export interface PickRow { lineItemId: string; name: string; place: string | null; done: number; of: number }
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

  async byCuid<T extends "assets" | "bulkAssets" | "kits">(table: T, id: string | null | undefined): Promise<Doc<T> | null> {
    if (!id || !this.budget.take(1)) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- three tables sharing the by_cuid index shape
    const row = (await (this.ctx.db.query(table) as any).withIndex("by_cuid", (q: any) => q.eq("id", id)).first()) as Doc<T> | null;
    return row && (row as unknown as { organizationId: string }).organizationId === this.orgId ? row : null;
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

/** Where a line's gear sits: its own unit or bin, its kit, else where most free units of its model live. */
async function linePlaceId(ctx: QueryCtx, r: Reader, orgId: string, line: Line): Promise<string | null> {
  if (line.assetId) return (await r.byCuid("assets", line.assetId))?.locationId ?? null;
  if (line.bulkAssetId) return (await r.byCuid("bulkAssets", line.bulkAssetId))?.locationId ?? null;
  if (line.kitId) return (await r.byCuid("kits", line.kitId))?.locationId ?? null;
  if (!line.modelId) return null;
  const want = r.budget.take(40);
  if (!want) return null;
  const [assets, bulks] = await Promise.all([
    ctx.db.query("assets").withIndex("by_modelId", (q) => q.eq("modelId", line.modelId!)).take(Math.ceil(want / 2)),
    ctx.db.query("bulkAssets").withIndex("by_modelId", (q) => q.eq("modelId", line.modelId!)).take(Math.floor(want / 2) || 1),
  ]);
  const free = assets.filter((a) => a.organizationId === orgId && a.isActive !== false && a.status === "AVAILABLE");
  const ours = bulks.filter((b) => b.organizationId === orgId && b.isActive !== false);
  return mostCommon([...free.map((a) => a.locationId), ...ours.map((b) => b.locationId)]);
}

async function newestTestTag(ctx: QueryCtx, orgId: string, assetId: string) {
  const rows = await ctx.db
    .query("testTagAssets")
    .withIndex("by_organizationId_assetId", (q) => q.eq("organizationId", orgId).eq("assetId", assetId))
    .take(5);
  return rows.filter((t) => t.isActive !== false).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0] ?? null;
}

/** "Booked on #2341 Hilton gala" when a dated booking on another job overlaps this one, else null. */
async function outElsewhere(ctx: QueryCtx, orgId: string, project: Doc<"projects">, assetId: string): Promise<string | null> {
  const w = getProjectWindow(project);
  if (w.start == null || w.end == null) return null;
  const other = await findAssetConflict(ctx, { assetId, orgId, excludeProjectId: project.id, rentalStart: w.start, rentalEnd: w.end });
  return other ? `#${other.projectNumber} ${other.name}` : null;
}

/** Up to `limit` free units of `modelId` that could go instead, nearest to `here` first. */
async function swapsFor(
  ctx: QueryCtx, r: Reader, orgId: string, project: Doc<"projects">, modelId: string, excludeAssetId: string | null,
  here: string | null, limit: number,
): Promise<Swap[]> {
  if (!r.budget.take(30)) return [];
  const bundle = await loadModelAvailabilityBundle(ctx, modelId, orgId);
  const pool = bundle.activeAssets.filter(
    (a) => a.id !== excludeAssetId && a.status === "AVAILABLE" && !a.kitId && !a.parentAssetId,
  );
  for (const a of pool.slice(0, 40)) await r.place(a.locationId);
  const ordered = nearestFirst(pool.map((a) => ({ a, locationId: a.locationId ?? null })), here, r.placeMap);
  const out: Swap[] = [];
  for (const { a } of ordered.slice(0, MAX_SWAP_CANDIDATES)) {
    if (out.length >= limit || !r.budget.take(8)) break;
    const [units, tt, elsewhere] = await Promise.all([
      unitsFor(ctx, orgId, "assetId", a.id),
      newestTestTag(ctx, orgId, a.id),
      outElsewhere(ctx, orgId, project, a.id),
    ]);
    // Any live unit row means it is already on a job (this one or another): not free to swap in.
    if (units.length > 0) continue;
    if (assetScanBlock(a, tt, elsewhere)) continue;
    out.push({ assetId: a.id, tag: a.assetTag, place: placeLabel(a.locationId, r.placeMap) });
  }
  return out;
}

/** The scanned unit's row on THIS job (live statuses and returned), if any. */
async function unitOnJob(ctx: QueryCtx, orgId: string, lineIds: ReadonlySet<string>, field: "assetId" | "bulkAssetId", id: string) {
  const rows = await ctx.db
    .query("projectLineItemUnits")
    .withIndex(field === "assetId" ? "by_assetId" : "by_bulkAssetId", (q) => q.eq(field, id))
    .take(50);
  return rows.find((u) => u.organizationId === orgId && lineIds.has(u.lineItemId) && u.status !== "CANCELLED") ?? null;
}

function unitState(u: Doc<"projectLineItemUnits">): "packed" | "out" | "back" | "to_pick" {
  if (u.status === "RETURNED" || u.returnedAt) return "back";
  if (u.status === "CHECKED_OUT") return "out";
  if (u.containerId || u.status === "PREPPED" || u.prepStatus === "PACKED") return "packed";
  return "to_pick";
}

async function caseCard(ctx: QueryCtx, r: Reader, orgId: string, c: Doc<"projectContainers">, lines: Line[]): Promise<SmartVerdict> {
  const units = (await ctx.db.query("projectLineItemUnits").withIndex("by_containerId", (q) => q.eq("containerId", c.id)).take(MAX_CASE_UNITS))
    .filter((u) => u.organizationId === orgId && u.status !== "CANCELLED");
  const byLine = new Map<string, { packed: number; tags: string[] }>();
  for (const u of units) {
    const row = byLine.get(u.lineItemId) ?? { packed: 0, tags: [] };
    row.packed += u.quantity ?? 1;
    if (u.assetId) {
      const a = await r.byCuid("assets", u.assetId);
      if (a) row.tags.push(a.assetTag);
    }
    byLine.set(u.lineItemId, row);
  }
  const lineById = new Map(lines.map((l) => [l.id, l]));
  const ids = new Set([...lines.filter((l) => l.plannedContainerId === c.id && l.status !== "CANCELLED").map((l) => l.id), ...byLine.keys()]);
  const rows: CaseRow[] = [];
  for (const id of ids) {
    const line = lineById.get(id);
    if (!line) continue;
    const got = byLine.get(id) ?? { packed: 0, tags: [] };
    const of = line.plannedContainerId === c.id ? Math.max(line.quantity ?? 0, got.packed) : got.packed;
    rows.push({ lineItemId: id, name: await lineName(r, line), packed: got.packed, of, tags: got.tags });
  }
  return {
    kind: "case", containerId: c.id, label: c.label, sealed: c.sealedAt != null,
    packed: rows.reduce((s, x) => s + Math.min(x.packed, x.of), 0),
    expected: rows.reduce((s, x) => s + x.of, 0),
    rows,
  };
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
    const r = new Reader(ctx, orgId, budget);
    const [lines, containers] = await Promise.all([liveRows(ctx, project, "projectLineItems"), liveRows(ctx, project, "projectContainers")]);
    const lineIds = new Set(lines.map((l) => l.id));
    const counts = floorCounts(lines);
    const progress = {
      packed: counts.packed, total: counts.items, out: counts.out, back: counts.back,
      cases: containers.length, toPickLines: counts.linesToPick,
    };

    // --- what the tag is -------------------------------------------------------------
    const tag = safeTag(value);
    let identity: SmartScanResult["identity"] = null;
    let verdict: SmartVerdict = { kind: "unknown" };
    let here: string | null = null;
    let scannedModelId: string | null = null;

    const asset = tag
      ? await ctx.db.query("assets").withIndex("by_organizationId_assetTag", (q) => q.eq("organizationId", orgId).eq("assetTag", tag)).first()
      : null;
    const bulk = tag && !asset
      ? await ctx.db.query("bulkAssets").withIndex("by_organizationId_assetTag", (q) => q.eq("organizationId", orgId).eq("assetTag", tag)).first()
      : null;
    const kit = tag && !asset && !bulk
      ? await ctx.db.query("kits").withIndex("by_organizationId_assetTag", (q) => q.eq("organizationId", orgId).eq("assetTag", tag)).first()
      : null;
    const container = asset
      ? containers.find((c) => c.assetId === asset.id)
      : bulk ? containers.find((c) => c.bulkAssetId === bulk.id) : undefined;

    if (tag && container) {
      identity = { tag, name: container.label, kind: "case", place: null };
      verdict = await caseCard(ctx, r, orgId, container, lines);
    } else if (asset) {
      here = asset.locationId ?? null;
      scannedModelId = asset.modelId;
      const model = await r.model(asset.modelId);
      identity = { tag: asset.assetTag, name: asset.customName ?? model?.name ?? asset.assetTag, kind: "asset", place: await r.label(here) };
      verdict = await assetVerdict(ctx, r, orgId, project, lines, lineIds, asset, mode, new Map(containers.map((c) => [c.id, c.label])));
    } else if (bulk) {
      here = bulk.locationId ?? null;
      scannedModelId = bulk.modelId;
      const model = await r.model(bulk.modelId);
      identity = { tag: bulk.assetTag, name: model?.name ?? bulk.assetTag, kind: "bulk", place: await r.label(here) };
      verdict = await bulkVerdict(ctx, r, orgId, project, lines, lineIds, bulk, mode);
    } else if (kit) {
      here = kit.locationId ?? null;
      identity = { tag: kit.assetTag, name: kit.name, kind: "kit", place: await r.label(here) };
      const line = lines.find((l) => l.kitId === kit.id && !l.isKitChild && l.status !== "CANCELLED") ?? null;
      verdict = { kind: "kit", onJob: line != null, lineItemId: line?.id ?? null };
    } else if (tag) {
      identity = { tag, name: tag, kind: "unknown", place: null };
    }

    // --- pick list and next up, nearest first ----------------------------------------
    const wrappers = new Set(lines.filter((l) => l.parentLineItemId && l.childKind !== "ACCESSORY").map((l) => l.parentLineItemId!));
    const leaves = lines
      .filter((l) => isFloorLeaf(l, wrappers))
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .slice(0, MAX_PICK_LIST);
    const placed = new Set(leaves.filter((l) => leftToPick(l) > 0).slice(0, MAX_PLACED_LINES).map((l) => l.id));
    const pickRows: (PickRow & { locationId: string | null })[] = [];
    for (const line of leaves) {
      const locationId = placed.has(line.id) ? await linePlaceId(ctx, r, orgId, line) : null;
      pickRows.push({
        lineItemId: line.id, name: await lineName(r, line), place: await r.label(locationId), locationId,
        done: doneOf(line), of: line.quantity ?? 0,
      });
    }
    const strip = ({ locationId: _l, ...row }: PickRow & { locationId: string | null }): PickRow => row;
    const nextUp = nearestFirst(pickRows.filter((p) => p.done < p.of), here, r.placeMap).slice(0, NEXT_UP).map(strip);

    // --- short for the job's dates (the scanned model only: one bundle per scan) ------
    let short: SmartScanResult["short"] = null;
    if (scannedModelId && lines.some((l) => l.modelId === scannedModelId && l.status !== "CANCELLED") && budget.take(50)) {
      const bundle = await loadModelAvailabilityBundle(ctx, scannedModelId, orgId);
      const w = getProjectWindow(project);
      const a = computeModelAvailability(bundle, { rentalStart: w.start, rentalEnd: w.end, excludeProjectId: project.id });
      const by = a.booked - a.effectiveStock;
      if (by > 0 && bundle.model) short = { modelName: bundle.model.name, by };
    }

    return { identity, verdict, progress, nextUp, pickList: pickRows.map(strip), short, truncated: budget.truncated };
  },
});

async function assetVerdict(
  ctx: QueryCtx, r: Reader, orgId: string, project: Doc<"projects">, lines: Line[], lineIds: ReadonlySet<string>,
  asset: Doc<"assets">, mode: SmartScanMode, caseLabels: ReadonlyMap<string, string>,
): Promise<SmartVerdict> {
  if (mode === "lookup") return { kind: "info", activity: await activityFromUnits(ctx, orgId, await unitsFor(ctx, orgId, "assetId", asset.id)) };

  if (asset.kitId) return { kind: "guard", guard: "kit_member", parentTag: (await r.byCuid("kits", asset.kitId))?.assetTag ?? null };
  if (asset.parentAssetId) return { kind: "guard", guard: "accessory", parentTag: (await r.byCuid("assets", asset.parentAssetId))?.assetTag ?? null };

  const unit = await unitOnJob(ctx, orgId, lineIds, "assetId", asset.id);
  const line = unit ? lines.find((l) => l.id === unit.lineItemId) ?? null : null;
  if (unit && line) {
    const state = unitState(unit);
    const name = await lineName(r, line);
    if (mode === "loadout") return state === "packed" ? { kind: "deploy", lineName: name } : state === "to_pick" ? { kind: "not_ready", lineName: name } : already(unit, line, name, state, caseLabels);
    if (mode === "returns") return state === "out" ? { kind: "return", lineName: name } : already(unit, line, name, state === "to_pick" ? "packed" : state, caseLabels);
    if (state !== "to_pick") return already(unit, line, name, state, caseLabels);
  }
  if (mode === "returns") return { kind: "info", activity: await activityFromUnits(ctx, orgId, await unitsFor(ctx, orgId, "assetId", asset.id)) };
  if (mode === "loadout") return { kind: "not_on_job", reason: "model", asks: null, suggestion: null };

  // pick
  const wanted = lines.some((l) => l.modelId === asset.modelId && !l.isKitChild && l.status !== "CANCELLED" && leftToPick(l) > 0);
  const [tt, elsewhere] = await Promise.all([newestTestTag(ctx, orgId, asset.id), outElsewhere(ctx, orgId, project, asset.id)]);
  const block = assetScanBlock(asset, tt, elsewhere);
  if (block) {
    const swaps = wanted ? await swapsFor(ctx, r, orgId, project, asset.modelId, asset.id, asset.locationId ?? null, MAX_SWAPS) : [];
    return { kind: "blocked", block, words: scanBlockWords(block), wanted, swaps };
  }
  const target = checkoutLineFor(lines, asset.modelId, "serialized");
  if (target && leftToPick(target) > 0) {
    return { kind: "pack", lineItemId: target.id, lineName: await lineName(r, target), done: doneOf(target), of: target.quantity ?? 0 };
  }
  if (lines.some((l) => l.modelId === asset.modelId && !l.isKitChild && l.status !== "CANCELLED")) {
    return { kind: "not_on_job", reason: "full", asks: null, suggestion: null };
  }
  return notOnJob(ctx, r, orgId, project, lines, asset.modelId, asset.locationId ?? null);
}

async function bulkVerdict(
  ctx: QueryCtx, r: Reader, orgId: string, project: Doc<"projects">, lines: Line[], lineIds: ReadonlySet<string>,
  bulk: Doc<"bulkAssets">, mode: SmartScanMode,
): Promise<SmartVerdict> {
  if (mode === "lookup" || mode === "returns") {
    const unit = mode === "returns" ? await unitOnJob(ctx, orgId, lineIds, "bulkAssetId", bulk.id) : null;
    const line = unit ? lines.find((l) => l.id === unit.lineItemId) : null;
    if (unit && line && unitState(unit) === "out") return { kind: "return", lineName: await lineName(r, line) };
    return { kind: "info", activity: await activityFromUnits(ctx, orgId, await unitsFor(ctx, orgId, "bulkAssetId", bulk.id)) };
  }
  const line = checkoutLineFor(lines, bulk.modelId, "bulk");
  if (!line) return mode === "pick" ? notOnJob(ctx, r, orgId, project, lines, bulk.modelId, bulk.locationId ?? null) : { kind: "not_on_job", reason: "model", asks: null, suggestion: null };
  const name = await lineName(r, line);
  if (mode === "loadout") return leftToPick(line) > 0 ? { kind: "not_ready", lineName: name } : { kind: "deploy", lineName: name };
  if (leftToPick(line) > 0) return { kind: "pack", lineItemId: line.id, lineName: name, done: doneOf(line), of: line.quantity ?? 0 };
  return { kind: "already", state: "packed", lineItemId: line.id, lineName: name, caseLabel: null, done: doneOf(line), of: line.quantity ?? 0 };
}

function already(
  unit: Doc<"projectLineItemUnits">, line: Line, name: string, state: "packed" | "out" | "back" | "to_pick",
  caseLabels: ReadonlyMap<string, string>,
): SmartVerdict {
  return {
    kind: "already", state: state === "to_pick" ? "packed" : state, lineItemId: line.id, lineName: name,
    caseLabel: unit.containerId ? caseLabels.get(unit.containerId) ?? null : null, done: doneOf(line), of: line.quantity ?? 0,
  };
}

/** Not on this job: what the job asks for in the same category, and the nearest free unit of it. */
async function notOnJob(
  ctx: QueryCtx, r: Reader, orgId: string, project: Doc<"projects">, lines: Line[], modelId: string, here: string | null,
): Promise<SmartVerdict> {
  const scanned = await r.model(modelId);
  let asks: Line | null = null;
  if (scanned?.categoryId) {
    for (const l of lines) {
      if (!l.modelId || l.isKitChild || l.status === "CANCELLED" || leftToPick(l) === 0) continue;
      const m = await r.model(l.modelId);
      if (m?.categoryId === scanned.categoryId) { asks = l; break; }
    }
  }
  if (!asks?.modelId) return { kind: "not_on_job", reason: "model", asks: null, suggestion: null };
  const askModel = await r.model(asks.modelId);
  const [swap] = await swapsFor(ctx, r, orgId, project, asks.modelId, null, here, 1);
  return {
    kind: "not_on_job", reason: "model", asks: askModel?.name ?? null,
    suggestion: swap && askModel ? { ...swap, modelName: askModel.name } : null,
  };
}
