import type { QueryCtx } from "../_generated/server";

/**
 * The org's models, categories and locations in full: the id -> doc maps every gear list read uses to enrich its rows
 * (`assets.listPage`, `assets.gallery`, `assetsMixed.listPage`). ONE loader, so the three tables are collected in one
 * place however many gear lists need them. They are an admin-defined catalog, bounded by the org's own setup, not by
 * transaction volume; each row is a point of the list's enrichment, so a partial read would print wrong names.
 */
export async function loadOrgCatalog(ctx: QueryCtx, orgId: string) {
  const [models, categories, locations] = await Promise.all([
    ctx.db.query("models").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect(), // r9.8-ok: bounded per-org catalog/config map (list enrichment) — see docs/exceptions.md R-8.3.3 (convex/lib/orgCatalog.ts)
    ctx.db.query("categories").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect(), // r9.8-ok: same, see docs/exceptions.md R-8.3.3 (convex/lib/orgCatalog.ts)
    ctx.db.query("locations").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect(), // r9.8-ok: same, see docs/exceptions.md R-8.3.3 (convex/lib/orgCatalog.ts)
  ]);
  return { models, categories, locations };
}
