import { v, ConvexError } from "convex/values";
import { query, mutation } from "./_generated/server";
import { callerMayRead, requireOrgReadFor, requireOrgReadDocFor, requireService } from "./lib/auth";
import { jobFor } from "./assets";
import { binLabelState, locationFill } from "./lib/locationFacts";
import * as enums from "./lib/validators";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { loadKitStates } from "./lib/kitState";
import { ReadBudget } from "./lib/readBudget";

/** Documents the record page's kit list may read to derive states (one budget; an uncovered kit prints its stored status). */
const KIT_STATE_BUDGET = 3000;

/**
 * Thin CRUD for Location (Convex table "locations"). GENERATED — Phase 2/5.
 *
 * AUTH (Phase 5, convex/lib/auth.ts): mutations require the trusted backend
 * SERVICE token (service-only mirror/read helpers; the browser-direct write path with RBAC +
 * validation + audit enforced inside Convex lives in the *Writes.ts mutations — see FEATUREDOCS/54). Org-scoped reads
 * accept the service token OR a user token scoped to the same org. Lookups use the
 * cuid (`id`) via by_cuid. See FEATUREDOCS/54.
 */

export const list = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    await requireOrgReadFor(ctx, orgId, "location"); // Phase 5 domain slice (#1001)
    return await ctx.db
      .query("locations")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)) // r9.8-ok: locations is a small bounded per-org set — see docs/exceptions.md R-8.3.3
      .collect();
  },
});

export const getById = query({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const doc = await ctx.db.query("locations").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
    await requireOrgReadDocFor(ctx, doc, "location"); // Phase 5 domain slice (#1001)
    return doc;
  },
});

// ─── Browser-direct reads (Phase 3 — replace getLocations + getLocation) ────────

/** Minimal location list (id/name/type) for pickers/selectors. name asc. */
export const listSimple = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    await requireOrgReadFor(ctx, orgId, "location"); // Phase 5 domain slice (#1001)
    const locs = await ctx.db.query("locations").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect(); // r9.8-ok: locations is a small bounded per-org set — see docs/exceptions.md R-8.3.3
    return locs
      .map((l) => ({ id: l.id, name: l.name, type: l.type ?? "WAREHOUSE" }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

/**
 * The location detail composite: parent, children (+ asset/bulk counts), the location's
 * assets/bulkAssets/kits (active, tag-asc, 50) with model names, projects (createdAt desc,
 * 20) with client names, media gallery (file-resolved), and relation counts. Rebuilt from
 * the org Convex lists; every join org-scoped. Dates → ISO strings (matches the deleted
 * action's serialized shape).
 */
export const detail = query({
  args: { id: v.string(), orgId: v.string() },
  handler: async (ctx, { id, orgId }) => {
    await requireOrgReadFor(ctx, orgId, "location"); // Phase 5 domain slice (#1001)
    // r9.8-ok: locations is a small bounded per-org set (tens of rows). — see docs/exceptions.md R-8.3.3
    const locs = await ctx.db.query("locations").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect();
    const self = locs.find((l) => l.id === id);
    if (!self) return null; // parity with the deleted getLocation (graceful not-found UI)

    // Read assets/bulk/kits/projects only for THIS location + its immediate children
    // (by_locationId, org-checked), not a full-org scan (R-9.8). All downstream uses
    // filter by exactly these locationIds, so the result set is identical.
    const childrenAll = locs.filter((l) => l.parentId === id);
    const targetLocIds = [id, ...childrenAll.map((c) => c.id)];
    const byLoc = async <T extends { organizationId: string }>(rows: Promise<T[]>[]) =>
      (await Promise.all(rows)).flat().filter((r) => r.organizationId === orgId);
    const [assets, bulk, kits, projects, models] = await Promise.all([
      byLoc(targetLocIds.map((lid) => ctx.db.query("assets").withIndex("by_locationId", (q) => q.eq("locationId", lid)).collect())),
      byLoc(targetLocIds.map((lid) => ctx.db.query("bulkAssets").withIndex("by_locationId", (q) => q.eq("locationId", lid)).collect())),
      byLoc(targetLocIds.map((lid) => ctx.db.query("kits").withIndex("by_locationId", (q) => q.eq("locationId", lid)).collect())),
      byLoc(targetLocIds.map((lid) => ctx.db.query("projects").withIndex("by_locationId", (q) => q.eq("locationId", lid)).collect())),
      // r9.8-ok: model catalog name map (bounded per-org catalog); resolved for display only. — see docs/exceptions.md R-8.3.3
      ctx.db.query("models").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect(),
    ]);
    const modelName = new Map(models.map((m) => [m.id, m.name]));

    const assetsHere = assets.filter((a) => a.locationId === id);
    const bulkHere = bulk.filter((b) => b.locationId === id);
    const kitsHere = kits.filter((k) => k.locationId === id);
    const projectsHere = projects.filter((p) => p.locationId === id);

    const _count = { assets: assetsHere.length, bulkAssets: bulkHere.length, kits: kitsHere.length, children: childrenAll.length, projects: projectsHere.length };
    // Exact figures from the FULL rows (the arrays below are capped at 50 a kind, so nothing may be counted from them):
    // `out` = of the rows directly here (the `_count` base), those out on a job; `contents` = every row the Contents tab
    // lists (active, here and in the bins).
    const isOut = (r: { status?: string }) => r.status === "CHECKED_OUT";
    const active = <T extends { isActive?: boolean }>(rows: T[]) => rows.filter((r) => r.isActive !== false);
    const stock = {
      out: [...assetsHere, ...bulkHere, ...kitsHere].filter(isOut).length,
      contents: active(assets).length + active(bulk).length + active(kits).length,
    };

    const parentRow = self.parentId ? locs.find((l) => l.id === self.parentId) : undefined;
    const parent = parentRow ? { id: parentRow.id, name: parentRow.name, address: parentRow.address ?? null, latitude: parentRow.latitude ?? null, longitude: parentRow.longitude ?? null } : null;

    // Bins: each child with its own derived facts (capacity, fill, label state, last movement), the Bins tab's rows.
    const children = [...childrenAll].sort((a, b) => a.name.localeCompare(b.name)).map((c) => {
      const counts = { assets: assets.filter((a) => a.locationId === c.id).length, bulkAssets: bulk.filter((b) => b.locationId === c.id).length, kits: kits.filter((k) => k.locationId === c.id).length };
      const stored = counts.assets + counts.bulkAssets + counts.kits;
      return {
        id: c.id, name: c.name, _count: counts, stored,
        capacity: c.capacity ?? null, fill: locationFill(stored, c.capacity),
        lastMovement: c.lastMovementAt ?? null, labelState: binLabelState(c.labelPrintedAt),
      };
    });

    const byTag = (a: { assetTag: string }, b: { assetTag: string }) => (a.assetTag < b.assetTag ? -1 : a.assetTag > b.assetTag ? 1 : 0);
    // Contents include the BINS' gear (`binId` / `binName` say which bin; null = stored directly here). The counts above stay "directly here".
    const binName = new Map(childrenAll.map((c) => [c.id, c.name]));
    const binOf = (locationId: string | undefined) => (locationId && locationId !== id ? { binId: locationId, binName: binName.get(locationId) ?? null } : { binId: null, binName: null });
    const seeJobs = await callerMayRead(ctx, orgId, "project");
    const shownAssets = assets.filter((a) => a.isActive !== false).sort(byTag).slice(0, 50);
    // `In case` = the kit a unit sits in; `Job` = the job it is out on (project read only; `jobFor` is org-checked end to end).
    const caseOf = new Map<string, { id: string; assetTag: string } | null>();
    for (const kitId of new Set(shownAssets.map((a) => a.kitId).filter((k): k is string => !!k))) {
      const k = await ctx.db.query("kits").withIndex("by_cuid", (q) => q.eq("id", kitId)).first();
      caseOf.set(kitId, k && k.organizationId === orgId ? { id: k.id, assetTag: k.assetTag } : null);
    }
    const assetsOut = [];
    for (const a of shownAssets) {
      const job = seeJobs && a.status === "CHECKED_OUT" ? await jobFor(ctx, orgId, a.id) : null;
      assetsOut.push({
        id: a.id, assetTag: a.assetTag, status: a.status ?? "AVAILABLE", model: a.modelId ? { name: modelName.get(a.modelId) ?? "" } : null,
        ...binOf(a.locationId), inCase: a.kitId ? caseOf.get(a.kitId) ?? null : null, job,
      });
    }
    const bulkOut = bulk.filter((b) => b.isActive !== false).sort(byTag).slice(0, 50)
      .map((b) => ({ id: b.id, assetTag: b.assetTag, status: b.status ?? "ACTIVE", model: b.modelId ? { name: modelName.get(b.modelId) ?? "" } : null, ...binOf(b.locationId) }));
    // A kit's state is DERIVED (convex/lib/kitState.ts): the record prints that, never the stored status.
    const shownKits = kits.filter((k) => k.isActive !== false).sort(byTag).slice(0, 50);
    const kitStates = await loadKitStates(ctx, orgId, shownKits, Date.now(), new ReadBudget(KIT_STATE_BUDGET));
    const kitsOut = shownKits.map((k) => ({ id: k.id, assetTag: k.assetTag, name: k.name, status: kitStates.get(k.id)?.key ?? "UNKNOWN" /* the budget bit: unknown, never the stored status */, ...binOf(k.locationId) }));

    // Jobs: those at this place, plus every job this place's gear is out on. `assetsFromHere` = this place's units out on it now.
    const fromHere = new Map<string, number>();
    for (const a of assetsOut) if (a.job) fromHere.set(a.job.id, (fromHere.get(a.job.id) ?? 0) + 1);
    const jobDocs = new Map(projectsHere.map((p) => [p.id, p]));
    for (const pid of fromHere.keys()) {
      if (jobDocs.has(pid)) continue;
      const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", pid)).first();
      if (p && p.organizationId === orgId) jobDocs.set(pid, p);
    }
    const projectsOut = [];
    for (const p of [...jobDocs.values()].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, 20)) {
      let client: { name: string } | null = null;
      if (p.clientId) {
        const c = await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", p.clientId as string)).first();
        client = c && c.organizationId === orgId ? { name: c.name } : { name: "" };
      }
      projectsOut.push({ id: p.id, projectNumber: p.projectNumber, name: p.name, status: p.status ?? "DRAFT", client, createdAt: new Date(p.createdAt ?? 0).toISOString(), assetsFromHere: fromHere.get(p.id) ?? 0, here: p.locationId === id });
    }

    // Media gallery (locationMedia by_locationId, sortOrder asc, file resolved org-scoped).
    const mediaRows = (await ctx.db.query("locationMedia").withIndex("by_locationId", (q) => q.eq("locationId", id)).collect())
      .filter((m) => m.organizationId === orgId)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    const media = [];
    for (const m of mediaRows) {
      const f = await ctx.db.query("fileUploads").withIndex("by_cuid", (q) => q.eq("id", m.fileId)).first();
      const file = f && f.organizationId === orgId ? { id: f.id, url: f.url, thumbnailUrl: f.thumbnailUrl ?? null, fileName: f.fileName, fileSize: f.fileSize, mimeType: f.mimeType } : null;
      media.push({ id: m.id, organizationId: m.organizationId, fileId: m.fileId, type: m.type ?? "DOCUMENT", displayName: m.displayName ?? null, sortOrder: m.sortOrder ?? 0, createdAt: new Date(m.createdAt ?? 0).toISOString(), file });
    }

    return {
      id: self.id, organizationId: self.organizationId, name: self.name,
      address: self.address ?? null, latitude: self.latitude ?? null, longitude: self.longitude ?? null,
      type: self.type ?? "WAREHOUSE", isDefault: self.isDefault ?? false, parentId: self.parentId ?? null,
      notes: self.notes ?? null, tags: self.tags ?? [],
      capacity: self.capacity ?? null, fill: locationFill(_count.assets + _count.bulkAssets + _count.kits, self.capacity),
      lastMovement: self.lastMovementAt ?? null, labelState: binLabelState(self.labelPrintedAt),
      createdAt: new Date(self.createdAt ?? 0).toISOString(), updatedAt: new Date(self.updatedAt ?? 0).toISOString(),
      parent, children, assets: assetsOut, bulkAssets: bulkOut, kits: kitsOut, projects: projectsOut, media, _count, stock,
    };
  },
});

/**
 * Asset + bulk-asset + kit counts per location (locationId → { assets, bulkAssets,
 * kits }) for the locations table — browser-native replacement for the
 * getLocationCounts server action. Tallies every org asset/bulkAsset/kit that has a
 * locationId (parity with the action, no filter). Fetched ONE-SHOT by the table
 * (counts have no liveness need) → not a reactive org-wide subscription (Appendix B).
 */
export const counts = query({
  args: { orgId: v.string() },
  returns: v.record(
    v.string(),
    v.object({ assets: v.number(), bulkAssets: v.number(), kits: v.number() }),
  ),
  handler: async (ctx, { orgId }) => {
    await requireOrgReadFor(ctx, orgId, "location"); // Phase 5 domain slice (#1001)
    const out: Record<string, { assets: number; bulkAssets: number; kits: number }> = {};
    const ensure = (id: string) => (out[id] ??= { assets: 0, bulkAssets: 0, kits: 0 });

    const assets = await ctx.db
      .query("assets")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)) // r9.8-ok: aggregation: tallies every org asset/bulk/kit per location (one-shot, not reactive)
      .collect();
    for (const a of assets) if (a.locationId) ensure(a.locationId).assets++;

    const bulkAssets = await ctx.db
      .query("bulkAssets")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)) // r9.8-ok: aggregation: tallies every org asset/bulk/kit per location (one-shot, not reactive)
      .collect();
    for (const b of bulkAssets) if (b.locationId) ensure(b.locationId).bulkAssets++;

    const kits = await ctx.db
      .query("kits")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)) // r9.8-ok: aggregation: tallies every org asset/bulk/kit per location (one-shot, not reactive)
      .collect();
    for (const k of kits) if (k.locationId) ensure(k.locationId).kits++;

    return out;
  },
});

export const create = mutation({
  args: {
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    address: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    type: v.optional(enums.LocationType),
    isDefault: v.optional(v.boolean()),
    parentId: v.optional(v.string()),
    notes: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireService(ctx);
    return await ctx.db.insert("locations", args);
  },
});

export const createIfMissing = mutation({
  args: {
    id: v.string(),
    organizationId: v.string(),
    name: v.string(),
    address: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    type: v.optional(enums.LocationType),
    isDefault: v.optional(v.boolean()),
    parentId: v.optional(v.string()),
    notes: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireService(ctx);
    const existing = await ctx.db.query("locations").withIndex("by_cuid", (q) => q.eq("id", args.id)).unique();
    if (existing) return { _id: existing._id, created: false };
    const _id = await ctx.db.insert("locations", args);
    return { _id, created: true };
  },
});

export const update = mutation({
  args: {
    id: v.string(),
    patch: v.object({
      organizationId: v.optional(v.string()),
      name: v.optional(v.string()),
      address: v.optional(v.string()),
      latitude: v.optional(v.number()),
      longitude: v.optional(v.number()),
      type: v.optional(enums.LocationType),
      isDefault: v.optional(v.boolean()),
      parentId: v.optional(v.string()),
      notes: v.optional(v.string()),
      tags: v.optional(v.array(v.string())),
      createdAt: v.optional(v.number()),
      updatedAt: v.optional(v.number()),
    }),
  },
  handler: async (ctx, { id, patch }) => {
    await requireService(ctx);
    const doc = await ctx.db.query("locations").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
    if (!doc) throw new ConvexError("locations not found: " + id);
    const safePatch = { ...patch };
    delete safePatch.organizationId;
    await ctx.db.patch(doc._id, safePatch);
    return doc._id;
  },
});

export const remove = mutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    await requireService(ctx);
    const doc = await ctx.db.query("locations").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
    if (!doc) throw new ConvexError("locations not found: " + id);
    await ctx.db.delete(doc._id);
  },
});

// ─── agentOps annotations (Phase 5 domain slice, #1001) ──────────────────────
export const agentOps: AgentOpsAnnotations = {
  list: { summary: "List all locations visible to the caller's org.", danger: "low", mcpTier: 1 },
  getById: { summary: "Get one location by id.", danger: "low", mcpTier: 1 },
  listSimple: { summary: "Minimal location list (id/name/type) for pickers.", danger: "low", mcpTier: 2 },
  detail: { summary: "Location detail composite: parent, children, contained assets/bulk/kits/projects, media.", danger: "low", mcpTier: 2 },
  counts: { summary: "Asset/bulk-asset/kit counts per location.", danger: "low", mcpTier: 3 },
};
