/**
 * What a model duplicate copies BESIDE the model row (UX fidelity, BK-A): the accessory plan
 * (`modelBulkAccessories` + `modelCustomAccessories`) and the model's check items
 * (`modelCheckItems`). Assets, bulk stock, photos and documents stay with the original.
 *
 * The forward write records a MANIFEST of what it created (each child's id and a fingerprint of the
 * fields it copied) in its own audit row, and the exact Undo (`undoDuplicateNative`) reads that
 * manifest back: it deletes the copy's children only while every one is still exactly as copied and
 * nothing else has been added, so an Undo can never delete an accessory or check someone added to the
 * copy afterwards. Child ids are derived from the new model id, so a duplicate is replay-safe.
 */
import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { collectCapped } from "./pagination";

/** A model carries a handful of accessories and checks; a source past this is refused rather than half-copied. */
export const MODEL_CHILD_CAP = 200;

type Table = "modelBulkAccessories" | "modelCustomAccessories" | "modelCheckItems";
export interface DuplicateManifest {
  rows: { table: Table; id: string; fp: string }[];
}

const fingerprint = (fields: unknown[]): string => JSON.stringify(fields);

const accessoryFp = (r: { bulkAssetId: string; quantity: number; inclusion?: string; sortOrder?: number; notes?: string }) =>
  fingerprint([r.bulkAssetId, r.quantity, r.inclusion ?? null, r.sortOrder ?? null, r.notes ?? null]);
const customFp = (r: { name: string; quantity: number; inclusion?: string; sortOrder?: number; notes?: string }) =>
  fingerprint([r.name, r.quantity, r.inclusion ?? null, r.sortOrder ?? null, r.notes ?? null]);
const checkFp = (r: { checkItemId: string; sortOrder?: number }) => fingerprint([r.checkItemId, r.sortOrder ?? null]);

const FP: Record<Table, (r: never) => string> = {
  modelBulkAccessories: accessoryFp as (r: never) => string,
  modelCustomAccessories: customFp as (r: never) => string,
  modelCheckItems: checkFp as (r: never) => string,
};

/** Each table read bounded and org-checked (`by_modelId` is global). */
async function readAcc(ctx: MutationCtx, orgId: string, modelId: string) {
  const { rows, truncated } = await collectCapped(ctx.db.query("modelBulkAccessories").withIndex("by_modelId", (q) => q.eq("modelId", modelId)), MODEL_CHILD_CAP);
  return { rows: rows.filter((r) => r.organizationId === orgId), truncated };
}
async function readCustom(ctx: MutationCtx, orgId: string, modelId: string) {
  const { rows, truncated } = await collectCapped(ctx.db.query("modelCustomAccessories").withIndex("by_modelId", (q) => q.eq("modelId", modelId)), MODEL_CHILD_CAP);
  return { rows: rows.filter((r) => r.organizationId === orgId), truncated };
}
async function readChecks(ctx: MutationCtx, orgId: string, modelId: string) {
  const { rows, truncated } = await collectCapped(ctx.db.query("modelCheckItems").withIndex("by_modelId", (q) => q.eq("modelId", modelId)), MODEL_CHILD_CAP);
  return { rows: rows.filter((r) => r.organizationId === orgId), truncated };
}

/** Copy the source's accessory plan and check items onto `newId`; returns the manifest for the audit row. */
export async function copyModelChildren(
  ctx: MutationCtx,
  a: { orgId: string; srcId: string; newId: string; actorId: string; now: number },
): Promise<DuplicateManifest> {
  const out: DuplicateManifest["rows"] = [];
  const acc = await readAcc(ctx, a.orgId, a.srcId);
  const custom = await readCustom(ctx, a.orgId, a.srcId);
  const checks = await readChecks(ctx, a.orgId, a.srcId);
  if (acc.truncated || custom.truncated || checks.truncated) throw new ConvexError({ code: "MODEL_TOO_LARGE_TO_COPY", message: "That model has too many accessories or checks to copy in one go." });
  let n = 0;
  for (const r of acc.rows) {
    const id = `${a.newId}-acc-${n++}`;
    await ctx.db.insert("modelBulkAccessories", {
      id, organizationId: a.orgId, modelId: a.newId, bulkAssetId: r.bulkAssetId, quantity: r.quantity,
      inclusion: r.inclusion, sortOrder: r.sortOrder, notes: r.notes, addedAt: a.now, addedById: a.actorId,
    });
    out.push({ table: "modelBulkAccessories", id, fp: accessoryFp(r) });
  }
  for (const r of custom.rows) {
    const id = `${a.newId}-cus-${n++}`;
    await ctx.db.insert("modelCustomAccessories", {
      id, organizationId: a.orgId, modelId: a.newId, name: r.name, quantity: r.quantity,
      inclusion: r.inclusion, sortOrder: r.sortOrder, notes: r.notes, addedAt: a.now, addedById: a.actorId,
    });
    out.push({ table: "modelCustomAccessories", id, fp: customFp(r) });
  }
  for (const r of checks.rows) {
    const id = `${a.newId}-chk-${n++}`;
    await ctx.db.insert("modelCheckItems", { id, organizationId: a.orgId, modelId: a.newId, checkItemId: r.checkItemId, sortOrder: r.sortOrder, createdAt: a.now });
    out.push({ table: "modelCheckItems", id, fp: checkFp(r) });
  }
  return { rows: out };
}

/**
 * The copy's children, when (and only when) they are exactly the ones the duplicate made: same ids, same
 * copied fields, nothing added. Returns the docs to delete, or null when anything differs.
 */
export async function untouchedChildren(ctx: MutationCtx, orgId: string, modelId: string, manifest: DuplicateManifest) {
  const reads: [Table, { rows: { id: string; _id: Id<Table> }[]; truncated: boolean }][] = [
    ["modelBulkAccessories", await readAcc(ctx, orgId, modelId)],
    ["modelCustomAccessories", await readCustom(ctx, orgId, modelId)],
    ["modelCheckItems", await readChecks(ctx, orgId, modelId)],
  ];
  const docs: { _id: Id<Table> }[] = [];
  for (const [table, { rows, truncated }] of reads) {
    const want = manifest.rows.filter((m) => m.table === table);
    if (truncated || rows.length !== want.length) return null;
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const m of want) {
      const r = byId.get(m.id);
      if (!r || FP[table](r as never) !== m.fp) return null;
      docs.push(r);
    }
  }
  return docs;
}
