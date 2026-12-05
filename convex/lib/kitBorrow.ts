import type { QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { getProjectWindow } from "./projectWindow";
import { collectCapped } from "./pagination";
import { unlimitedBudget, type ReadBudget } from "./readBudget";

/**
 * "Borrowed" is a DERIVED fact, never stored: a serialised kit member is borrowed while a unit of it is PACKED (or out)
 * on a line that is NOT under its own kit. The kit's catalogue contents (`asset.kitId`, `kitSerializedItems`) never change.
 * The borrow ends with no write when the unit is cancelled / returned / un-packed, because the unit row says so.
 */
export type KitBorrow = {
  assetId: string;
  assetTag: string;
  unitId: string;
  lineItemId: string;
  projectId: string;
  projectNumber: string;
  projectName: string;
  holdStart: number | null;
  holdEnd: number | null;
};

/** Pure: a unit that holds its asset away from its kit. */
export function isBorrowUnit(unit: Pick<Doc<"projectLineItemUnits">, "status" | "prepStatus">, underOwnKit: boolean): boolean {
  if (underOwnKit) return false;
  if (unit.status === "CANCELLED" || unit.status === "RETURNED") return false;
  return unit.prepStatus === "PACKED" || unit.status === "CHECKED_OUT";
}

/** How many parent hops a line is walked up to find its kit. */
const MAX_PARENT_LEVELS = 3;
/** Unit rows one asset's read may take. */
const UNIT_ROWS_CAP = 200;
/** Member rows one kit's read may take. */
const MEMBER_ROWS_CAP = 500;

type Spend = ((n: number) => boolean) & { cut: () => null };
const spender = (budget: ReadBudget): Spend => {
  const spend = (n: number) => {
    if (budget.take(n) < n) {
      budget.truncated = true;
      return false;
    }
    return true;
  };
  spend.cut = (): null => {
    budget.truncated = true;
    return null;
  };
  return spend;
};

/** Walk the line, then its parents (max 3 levels), looking for one of the asset's own kits. `null` = budget cut. */
async function isUnderOwnKit(ctx: Pick<QueryCtx, "db">, orgId: string, line: Doc<"projectLineItems">, ownKitIds: Set<string>, spend: Spend): Promise<boolean | null> {
  let cur: Doc<"projectLineItems"> | null = line;
  for (let level = 0; cur && level <= MAX_PARENT_LEVELS; level++) {
    if (cur.kitId && ownKitIds.has(cur.kitId)) return true;
    const parentId: string | undefined = cur.parentLineItemId;
    if (!parentId) return false;
    if (!spend(1)) return null;
    const parent: Doc<"projectLineItems"> | null = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", parentId)).first();
    cur = parent && parent.organizationId === orgId ? parent : null;
  }
  return false;
}

/** Is this line (or a parent within 3 levels) carrying the kit? Unbudgeted: a guard must never answer "unknown". */
export async function lineIsUnderKit(ctx: Pick<QueryCtx, "db">, orgId: string, line: Doc<"projectLineItems">, kitId: string): Promise<boolean> {
  return (await isUnderOwnKit(ctx, orgId, line, new Set([kitId]), spender(unlimitedBudget()))) === true;
}

/** Statuses a borrow can hold (an absent status is a legacy row). History (CANCELLED / RETURNED) never competes for the cap. */
const LIVE_UNIT_STATUSES = [undefined, "QUOTED", "CONFIRMED", "PREPPED", "CHECKED_OUT"] as const;

/** The asset's live unit rows, through the index's status segment. `null` = a read was cut (unknown, never "none"). */
async function readLiveUnits(ctx: Pick<QueryCtx, "db">, orgId: string, assetId: string, spend: Spend): Promise<Doc<"projectLineItemUnits">[] | null> {
  const all: Doc<"projectLineItemUnits">[] = [];
  for (const status of LIVE_UNIT_STATUSES) {
    const { rows, truncated } = await collectCapped(
      ctx.db.query("projectLineItemUnits").withIndex("by_organizationId_assetId_status", (q) => q.eq("organizationId", orgId).eq("assetId", assetId).eq("status", status)),
      UNIT_ROWS_CAP,
    );
    if (truncated) return spend.cut();
    if (!spend(rows.length)) return null;
    all.push(...rows);
  }
  return all;
}

/** One unit's borrow: `"none"` when it is not one, `null` when the budget cut. */
async function borrowOfUnit(
  ctx: Pick<QueryCtx, "db">,
  orgId: string,
  asset: Doc<"assets">,
  unit: Doc<"projectLineItemUnits">,
  ownKitIds: Set<string>,
  spend: Spend,
  now: number,
): Promise<KitBorrow | "none" | null> {
  // Cheap filter first: only a unit that could hold the asset needs its line read.
  if (!isBorrowUnit(unit, false)) return "none";
  if (!spend(2)) return null;
  const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", unit.lineItemId)).first();
  if (!line || line.organizationId !== orgId) return "none";
  const project = await liveProjectOf(ctx, orgId, line);
  if (!project) return "none";
  const underOwnKit = await isUnderOwnKit(ctx, orgId, line, ownKitIds, spend);
  if (underOwnKit === null) return null;
  if (!isBorrowUnit(unit, underOwnKit)) return "none";
  return toBorrow(asset, unit, line, project, now);
}

/** The line's project, only when it is a non-template project of the org and the line is on its LIVE version. */
async function liveProjectOf(ctx: Pick<QueryCtx, "db">, orgId: string, line: Doc<"projectLineItems">): Promise<Doc<"projects"> | null> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", line.projectId)).first();
  if (!project || project.organizationId !== orgId || project.isTemplate) return null;
  return line.versionId === project.liveVersionId ? project : null;
}

function toBorrow(asset: Doc<"assets">, unit: Doc<"projectLineItemUnits">, line: Doc<"projectLineItems">, project: Doc<"projects">, now: number): KitBorrow {
  const w = getProjectWindow(project);
  return {
    assetId: asset.id,
    assetTag: asset.assetTag,
    unitId: unit.id,
    lineItemId: line.id,
    projectId: project.id,
    projectNumber: project.projectNumber,
    projectName: project.name,
    holdStart: w.start,
    // Overdue keeps blocking: while the unit is not RETURNED its hold never ends before now.
    holdEnd: w.end === null ? null : Math.max(w.end, now),
  };
}

/**
 * One asset's borrows. `ownKitIds` are the kits a line may carry and still be "the asset's own" (the kit being asked about
 * and the asset's own nested kit). `null` = the budget could not cover it.
 */
async function borrowsOfAsset(
  ctx: Pick<QueryCtx, "db">,
  orgId: string,
  asset: Doc<"assets">,
  ownKitIds: Set<string>,
  spend: Spend,
  now: number,
): Promise<KitBorrow[] | null> {
  const rows = await readLiveUnits(ctx, orgId, asset.id, spend);
  if (rows === null) return null;
  const out: KitBorrow[] = [];
  for (const unit of rows) {
    const b = await borrowOfUnit(ctx, orgId, asset, unit, ownKitIds, spend, now);
    if (b === null) return null;
    if (b !== "none") out.push(b);
  }
  return out;
}

function unaffordable(budget: ReadBudget): null {
  budget.truncated = true;
  return null;
}

async function loadAsset(ctx: Pick<QueryCtx, "db">, orgId: string, assetId: string): Promise<Doc<"assets"> | null> {
  const a = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", assetId)).first();
  return a && a.organizationId === orgId ? a : null;
}

/**
 * The kit's serialised members that are currently borrowed onto another line. `null` = the budget could not cover the
 * read, so the answer is unknown (never "none"). `by_kitId` is global, so every row is org re-checked.
 */
export async function loadBorrowedMembers(
  ctx: Pick<QueryCtx, "db">,
  orgId: string,
  kitId: string,
  budget: ReadBudget,
  now: number,
): Promise<KitBorrow[] | null> {
  const spend = spender(budget);
  if (!budget.hasRoom) return unaffordable(budget);
  const room = Math.min(MEMBER_ROWS_CAP, budget.left);
  const { rows, truncated } = await collectCapped(ctx.db.query("kitSerializedItems").withIndex("by_kitId", (q) => q.eq("kitId", kitId)), room);
  // Charged first; a cut (the room or the budget) makes the answer unknown, never a shorter list.
  if (!spend(rows.length) || truncated) return unaffordable(budget);
  const members = rows.filter((r) => r.organizationId === orgId);
  const out: KitBorrow[] = [];
  for (const m of members) {
    if (!spend(1)) return null;
    const asset = await loadAsset(ctx, orgId, m.assetId);
    if (!asset) continue;
    const own = new Set<string>([kitId]);
    if (asset.kitId) own.add(asset.kitId);
    const b = await borrowsOfAsset(ctx, orgId, asset, own, spend, now);
    if (b === null) return null;
    out.push(...b);
  }
  return out;
}

/**
 * The same rule for one asset (the scan and the add-line guards ask about the unit in hand). `null` = a read was cut, so
 * the answer is UNKNOWN: callers MUST treat null as "may be borrowed" (fail closed), never as "no borrows".
 */
export async function loadBorrowsForAsset(ctx: Pick<QueryCtx, "db">, orgId: string, assetId: string, now: number): Promise<KitBorrow[] | null> {
  const asset = await loadAsset(ctx, orgId, assetId);
  if (!asset || !asset.kitId) return [];
  return borrowsOfAsset(ctx, orgId, asset, new Set([asset.kitId]), spender(unlimitedBudget()), now);
}
