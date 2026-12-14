/**
 * Look a SCANNED value up on a stock table's org-scoped tag index, trying the value itself first and then
 * its other UPC spellings (`scanTagForms`): the camera reads UPC as a 13-digit GTIN, a tag may be stored as
 * the printed 12-digit UPC-A or 8-digit UPC-E. Every scan lookup reads through here; uniqueness checks on a
 * write do not (they compare the exact tag being saved).
 */
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { scanTagForms } from "./upcTagForms";

export type TagTable = "assets" | "bulkAssets" | "kits";
type Reader = Pick<QueryCtx, "db">;

const BY_TAG: { [T in TagTable]: (ctx: Reader, orgId: string, tag: string) => Promise<Doc<T> | null> } = {
  assets: (ctx, orgId, tag) => ctx.db.query("assets").withIndex("by_organizationId_assetTag", (q) => q.eq("organizationId", orgId).eq("assetTag", tag)).first(),
  bulkAssets: (ctx, orgId, tag) => ctx.db.query("bulkAssets").withIndex("by_organizationId_assetTag", (q) => q.eq("organizationId", orgId).eq("assetTag", tag)).first(),
  kits: (ctx, orgId, tag) => ctx.db.query("kits").withIndex("by_organizationId_assetTag", (q) => q.eq("organizationId", orgId).eq("assetTag", tag)).first(),
};

export async function findByScanTag<T extends TagTable>(ctx: Reader, table: T, orgId: string, tag: string): Promise<Doc<T> | null> {
  const read: (ctx: Reader, orgId: string, tag: string) => Promise<Doc<T> | null> = BY_TAG[table];
  for (const form of scanTagForms(tag)) {
    const doc = await read(ctx, orgId, form);
    if (doc) return doc;
  }
  return null;
}
