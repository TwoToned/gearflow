import { v, ConvexError } from "convex/values";
import { query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgReadFor } from "./lib/auth";
import { expectedOnShelf, placeTrail } from "./lib/locationCountFacts";
import type { AgentOpsAnnotations } from "./lib/agentOps";

/**
 * The reads behind a location's `Start a count…` (a SIMPLE count, owner decision 2026-12-01). The count itself is client
 * state and is never stored: these two reads give it what it compares against. Nothing here writes; a resolved
 * discrepancy goes through the existing Move (`assetWrites.updateNative`) and Report issue (`incidentWrites`) writes,
 * each with its own exact Undo, and the activity log is the record.
 */

/** Units a count will list; a place holding more says so (`truncated`) and the count refuses to claim `missing`. */
export const COUNT_UNIT_CAP = 500;

/**
 * Every active tagged unit that should be ON THE SHELF at this place or in its bins: home here, status available or reserved
 * (`expectedOnShelf`). Units out on a job, in maintenance, lost, sold or retired are not expected on the shelf. Org-checked
 * end to end (a place of another org is `null`); bounded per place by `COUNT_UNIT_CAP`.
 */
export const expected = query({
  args: { orgId: v.string(), id: v.string() },
  handler: async (ctx, { orgId, id }) => {
    await requireOrgReadFor(ctx, orgId, "asset");
    const place = await ctx.db.query("locations").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!place || place.organizationId !== orgId) return null;
    const children = (await ctx.db.query("locations").withIndex("by_parentId", (q) => q.eq("parentId", id)).take(200)).filter((c) => c.organizationId === orgId);
    const units: CountUnitRow[] = [];
    let truncated = false;
    for (const loc of [place, ...children]) {
      const here = await unitsAt(ctx, orgId, loc, loc.id === id ? null : loc);
      units.push(...here.units);
      truncated = truncated || here.truncated;
    }
    units.sort((x, y) => (x.assetTag < y.assetTag ? -1 : x.assetTag > y.assetTag ? 1 : 0));
    return { units: units.slice(0, COUNT_UNIT_CAP), truncated: truncated || units.length > COUNT_UNIT_CAP, cap: COUNT_UNIT_CAP };
  },
});

interface CountUnitRow { id: string; assetTag: string; name: string; binId: string | null; binName: string | null }

/** The on-shelf units stored at ONE place (`bin` = that place when it is a bin, so each row names it). Org-checked. */
async function unitsAt(ctx: QueryCtx, orgId: string, loc: Doc<"locations">, bin: Doc<"locations"> | null): Promise<{ units: CountUnitRow[]; truncated: boolean }> {
  const rows = await ctx.db.query("assets").withIndex("by_locationId", (q) => q.eq("locationId", loc.id)).take(COUNT_UNIT_CAP + 1);
  const units: CountUnitRow[] = [];
  for (const a of rows.slice(0, COUNT_UNIT_CAP).filter((r) => isCountable(r, orgId))) {
    units.push({ id: a.id, assetTag: a.assetTag, name: await modelNameOf(ctx, orgId, a.modelId), binId: bin?.id ?? null, binName: bin?.name ?? null });
  }
  return { units, truncated: rows.length > COUNT_UNIT_CAP };
}

const isCountable = (a: Doc<"assets">, orgId: string) => a.organizationId === orgId && a.isActive !== false && expectedOnShelf(a.status);

async function modelNameOf(ctx: QueryCtx, orgId: string, modelId: string | undefined): Promise<string> {
  const m = modelId ? await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", modelId)).first() : null;
  return m && m.organizationId === orgId ? m.name : "";
}

/** One scanned unit's recorded home, for the count's `Unexpected` list (`recorded in Warehouse B / C3`). */
export const unit = query({
  args: { orgId: v.string(), assetId: v.string() },
  handler: async (ctx, { orgId, assetId }) => {
    await requireOrgReadFor(ctx, orgId, "asset");
    const a = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", assetId)).first();
    if (!a || a.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Asset not found." });
    const model = a.modelId ? await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", a.modelId)).first() : null;
    const places = a.locationId ? await trailFor(ctx, orgId, a.locationId) : null;
    return {
      id: a.id, assetTag: a.assetTag, name: model && model.organizationId === orgId ? model.name : "",
      status: a.status ?? "AVAILABLE", active: a.isActive !== false, locationId: a.locationId ?? null, recordedIn: places,
    };
  },
});

async function trailFor(ctx: QueryCtx, orgId: string, locationId: string): Promise<string | null> {
  const chain: { id: string; name: string; parentId?: string }[] = [];
  let cur: string | undefined = locationId;
  for (let i = 0; i < 6 && cur; i++) {
    const at: string = cur;
    const l: Doc<"locations"> | null = await ctx.db.query("locations").withIndex("by_cuid", (q) => q.eq("id", at)).first();
    if (!l || l.organizationId !== orgId) break;
    chain.push(l);
    cur = l.parentId;
  }
  return placeTrail(chain);
}

export const agentOps: AgentOpsAnnotations = {
  expected: { summary: "List the tagged units expected on the shelf at a location and its bins (the input of a stocktake).", danger: "low", mcpTier: 3 },
  unit: { summary: "One unit's status and recorded location, for reconciling a stocktake.", danger: "low", mcpTier: 3 },
};
