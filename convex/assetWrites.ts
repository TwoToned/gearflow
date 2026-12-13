import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { requireOrgPermission, resolveActor, type Actor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { writeActivityLog } from "./lib/audit";
import { bumpAssetCounters, bumpCountersForTable } from "./lib/counters";
import { assertStrLen, assertNumRange } from "./lib/fieldGuards";
import { reserveAssetTagCounter } from "./lib/assetTagCounter";
import { registerAssetTestTag, backfillTestTagAssetsCore } from "./lib/testtagBackfill";
import { assertNoRetireBypass, retireAssetCore, type RetiredTestTag } from "./lib/assetRetire";
import { assetHistoryReason, assetHistoryText } from "./lib/assetHistory";
import { diffFields, recordFieldEdit, undoFieldEdit } from "./lib/fieldEditUndo";
import { assertMemberInOrg, assertRefInOrg } from "./lib/orgRef";
import { LocationMovements, stampLocationMovement } from "./lib/locationMovement";
import * as enums from "./lib/validators";
import type { AgentOpsAnnotations } from "./lib/agentOps";

/**
 * Native ASSET write mutations (Phase 5 — Convex becomes the domain layer, not just
 * a write target).
 *
 * ADDITIVE + ISOLATED: the generated service mutations in convex/assets.ts are left
 * untouched, so the live server-action write path is unchanged. These new mutations
 * are the native path — each enforces, in ONE transaction:
 *   • RBAC (requireOrgPermission — 5a): the same resource/action the server action's
 *     requirePermission checked, now unbypassable at the Convex boundary. Because
 *     Convex mutations are PUBLIC, this is what makes it safe for a browser/user token
 *     to call the mutation directly (5d optimistic) — relaxing requireService without
 *     this would open a hole.
 *   • Domain invariants (5b): per-mutation (dup-tag guards, status rules, …).
 *   • Atomic audit (5c): the activityLogs row is written in the same transaction as
 *     the data change via writeActivityLog, so data + audit can't drift.
 *
 * `actor` carries the acting user for the audit trail (a service-token call has no
 * user identity of its own, so the caller passes it; a user-token call can pass its
 * own id). `auditId` + `now` are caller-generated (a Convex mutation can't mint a
 * cuid — Math.random is non-deterministic) and keep the write deterministic.
 *
 * `updateNotesNative` is the mechanism-prover: the simplest asset write (notes-only,
 * no cross-entity invariant) exercising the full RBAC + atomic-audit pattern that the
 * heavier create/update/delete mutations will reuse.
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });

/**
 * Mirrors `assetSchema` (src/lib/validations/asset.ts) string-length + price bounds —
 * `v.string()`/`v.number()` only enforce type, not these business constraints, so a
 * browser-direct caller bypassing the client Zod parse would otherwise skip them
 * entirely (R-8.6.2). `assetTag` presence is checked separately by the dup-tag path;
 * only its length is a shared concern here.
 */
/** The warranty rule, ONE copy: create checks the two it is given; update checks the EFFECTIVE pair (a patch that sets one is checked against the stored other). */
function assertWarrantyOrder(purchaseDate: number | null | undefined, warrantyExpiry: number | null | undefined): void {
  if (purchaseDate != null && warrantyExpiry != null && warrantyExpiry < purchaseDate) {
    throw new ConvexError("Warranty can't end before the purchase date");
  }
}

function assertAssetFields(f: {
  assetTag?: string;
  serialNumber?: string;
  customName?: string;
  purchaseSupplier?: string;
  purchaseOrderNumber?: string;
  ownerName?: string;
  notes?: string;
  barcode?: string;
  purchasePrice?: number;
  purchaseDate?: number;
  warrantyExpiry?: number;
}): void {
  assertWarrantyOrder(f.purchaseDate, f.warrantyExpiry);
  if (f.assetTag != null) assertStrLen(f.assetTag, "assetTag", { min: 1, max: 50 });
  assertStrLen(f.serialNumber, "serialNumber", { max: 100 });
  assertStrLen(f.customName, "customName", { max: 200 });
  assertStrLen(f.purchaseSupplier, "purchaseSupplier", { max: 200 });
  assertStrLen(f.purchaseOrderNumber, "purchaseOrderNumber", { max: 100 });
  assertStrLen(f.ownerName, "ownerName", { max: 200 });
  assertStrLen(f.notes, "notes", { max: 2000 });
  assertStrLen(f.barcode, "barcode", { max: 100 });
  assertNumRange(f.purchasePrice, "purchasePrice", { min: 0 });
}

export const updateNotesNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    notes: v.union(v.string(), v.null()),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, notes, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "asset"); // browser-direct kill-switch
    await enforceBrowserWriteLimit(ctx); // per-user browser-direct budget
    await requireOrgPermission(ctx, orgId, "asset", "update");
    const actor = await resolveActor(ctx, suppliedActor);

    const asset = await ctx.db
      .query("assets")
      .withIndex("by_cuid", (q) => q.eq("id", id))
      .first();
    if (!asset) throw new ConvexError("Asset not found: " + id);
    // Defence in depth: the RBAC guard already checked the token's org, but the
    // asset must belong to it too (a valid member of org A can't edit org B's asset).
    if (asset.organizationId !== orgId) {
      throw new ConvexError("Forbidden: organization mismatch.");
    }

    // `undefined` clears the field (matches updateAssetNotes' clear-to-null).
    await ctx.db.patch(asset._id, { notes: notes ?? undefined, updatedAt: now });

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: orgId,
      action: "UPDATE",
      entityType: "asset",
      entityId: id,
      entityName: asset.assetTag,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Updated notes on asset ${asset.assetTag}`,
      assetId: id,
      createdAt: now,
    });

    return { ok: true as const };
  },
});

/**
 * archiveNative — soft-retire an asset (isActive:false + status RETIRED) and retire
 * any linked test&tag entries, all in one transaction. RBAC(asset,update). Mirrors
 * archiveAsset (src/server/assets.ts:865); adds an audit row (the server action
 * wrote none — an intentional improvement, not a parity break on data state).
 */
export const archiveNative = mutation({
  // `undoable` is false when the asset was already retired (nothing changed, so
  // there is nothing to undo and no snapshot was written).
  returns: v.object({ ok: v.boolean(), undoable: v.boolean() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "asset"); // browser-direct kill-switch
    await enforceBrowserWriteLimit(ctx); // per-user browser-direct budget
    await requireOrgPermission(ctx, orgId, "asset", "update");
    const actor = await resolveActor(ctx, suppliedActor);

    const asset = await ctx.db
      .query("assets")
      .withIndex("by_cuid", (q) => q.eq("id", id))
      .first();
    if (!asset) throw new ConvexError("Asset not found: " + id);
    if (asset.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");

    // A unit that is out on a job comes back first: retiring it would strand the job's hold on it, and the
    // return / check-in would then have to un-retire it (RETIRED is one-way, no writer overwrites it).
    if (asset.status === "CHECKED_OUT") {
      throw new ConvexError({ code: "ASSET_CHECKED_OUT", message: `${asset.assetTag} is out on a job. Return it before retiring it.` });
    }

    const { diff, testTags } = await retireAssetCore(ctx, orgId, asset, now);

    // The audit row IS the Undo's snapshot: asset fields before/after + the T&T rows the
    // retire changed (`undoRetireNative` reads both; the client supplies no prior value).
    if (diff) {
      await recordFieldEdit(ctx, {
        orgId, entityType: "asset", entityId: id, entityName: asset.assetTag, auditId, actor, now,
        summary: `Retired asset ${asset.assetTag}`, diff, links: { assetId: id },
        extraDetails: { archived: true, testTags },
      });
    } else {
      await writeActivityLog(ctx, {
        id: auditId, organizationId: orgId, action: "UPDATE", entityType: "asset", entityId: id,
        entityName: asset.assetTag, userId: actor.userId, userName: actor.userName,
        summary: `Retired asset ${asset.assetTag}`, details: { archived: true }, assetId: id, createdAt: now,
      });
    }

    return { ok: true as const, undoable: diff != null };
  },
});

/**
 * undoRetireNative — the exact reverse of ONE `archiveNative` or `reinstateNative`,
 * addressed by that call's `auditId`. Ids only: the prior status / isActive and the
 * T&T rows the retire changed all come from the forward audit row (fieldEditUndo:
 * author only, server-clock window, once only, per-field compare-and-set). The T&T
 * rows must still be exactly as the retire left them, else the whole Undo refuses
 * (`CHANGED_SINCE`) and nothing is written. Never deletes anything.
 */
export const undoRetireNative = mutation({
  returns: v.object({ restored: v.array(v.string()) }),
  args: {
    id: v.string(),
    orgId: v.string(),
    auditId: v.string(),
    actor: actorValidator,
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, auditId, actor: suppliedActor, now }) => {
    await assertWritesEnabled(ctx, "asset");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "asset", "update");
    const actor = await resolveActor(ctx, suppliedActor);

    const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", auditId)).first();
    const testTags = row && row.organizationId === orgId
      ? ((row.details as { testTags?: RetiredTestTag[] } | undefined)?.testTags ?? [])
      : [];
    const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).first();

    return undoFieldEdit(ctx, {
      orgId, entityType: "asset", entityId: id, entityName: asset?.assetTag ?? id, auditId, actor, now,
      load: async () => (asset && asset.organizationId === orgId ? asset : null),
      apply: async (doc, plan) => {
        // Check EVERY T&T row first so a refusal writes nothing.
        const rows = [];
        for (const t of testTags) {
          const tt = await ctx.db.query("testTagAssets").withIndex("by_cuid", (q) => q.eq("id", t.id)).first();
          if (!tt || tt.organizationId !== orgId || tt.status !== "RETIRED" || tt.isActive !== false) {
            throw new ConvexError({ code: "CHANGED_SINCE", message: "Can't undo: its test & tag record changed since." });
          }
          rows.push({ tt, prior: t });
        }
        const patch = { ...plan.set, ...Object.fromEntries(plan.clear.map((k) => [k, undefined])), updatedAt: now };
        await ctx.db.patch(doc._id, patch);
        await bumpAssetCounters(ctx, orgId, doc, { ...doc, ...patch });
        for (const { tt, prior } of rows) {
          await ctx.db.patch(tt._id, {
            status: (prior.status ?? undefined) as typeof tt.status,
            isActive: prior.isActive ?? undefined,
            updatedAt: now,
          });
        }
      },
    });
  },
});

/**
 * reinstateNative — bring a RETIRED asset back (isActive true, status AVAILABLE).
 * Its T&T rows are NOT revived (ruling Q-5): the health checklist then reads `not
 * registered` with `Register`. Audited with the same snapshot, so `undoRetireNative`
 * reverses it exactly.
 */
export const reinstateNative = mutation({
  returns: v.object({ ok: v.boolean(), undoable: v.boolean() }),
  args: { id: v.string(), orgId: v.string(), actor: actorValidator, auditId: v.string(), now: v.number() },
  handler: async (ctx, { id, orgId, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "asset");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "asset", "update");
    const actor = await resolveActor(ctx, suppliedActor);

    const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!asset) throw new ConvexError("Asset not found: " + id);
    if (asset.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");

    // Reinstate is the way back from RETIRED only: it must never reset a unit that is out,
    // in maintenance or lost to AVAILABLE (that would make gear bookable that is not).
    if (asset.status !== "RETIRED") {
      throw new ConvexError({ code: "NOT_RETIRED", message: `Asset ${asset.assetTag} is not retired, so it can't be reinstated.` });
    }
    const set = { isActive: true, status: "AVAILABLE" as const };
    const diff = diffFields(asset, { ...asset, ...set }, ["status", "isActive"]);
    if (!diff) return { ok: true as const, undoable: false };
    await ctx.db.patch(asset._id, { ...set, updatedAt: now });
    await bumpAssetCounters(ctx, orgId, asset, { ...asset, ...set });
    await recordFieldEdit(ctx, {
      orgId, entityType: "asset", entityId: id, entityName: asset.assetTag, auditId, actor, now,
      summary: `Reinstated asset ${asset.assetTag}`, diff, links: { assetId: id },
    });
    return { ok: true as const, undoable: true };
  },
});

/**
 * deleteNative — hard-delete an asset. Enforces the orphan guards transactionally
 * (mirrors deleteAsset, src/server/assets.ts:771): reject if it's referenced by any
 * project line item, is a kit member, or has serialized/bulk accessory children.
 * Retires linked T&T entries, then removes the row + writes the DELETE audit — all
 * atomic, so the guards can't race the delete. RBAC(asset,delete).
 *
 * Throws a distinct ConvexError code per guard so the client can surface the exact
 * reason (the mirror/UI reads `error.data`).
 */
export const deleteNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "asset"); // browser-direct kill-switch
    await enforceBrowserWriteLimit(ctx); // per-user browser-direct budget
    await requireOrgPermission(ctx, orgId, "asset", "delete");
    const actor = await resolveActor(ctx, suppliedActor);

    const asset = await ctx.db
      .query("assets")
      .withIndex("by_cuid", (q) => q.eq("id", id))
      .first();
    if (!asset) throw new ConvexError("Asset not found: " + id);
    if (asset.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");

    // D32: Delete is only for a bare row. The ONE history rule (`assetHistoryReason`, which
    // also covers a job, a kit and attached accessories); the UI's `canDelete` is its answer.
    const history = await assetHistoryReason(ctx, orgId, { assetId: id });
    if (history) {
      throw new ConvexError({
        code: "ASSET_HAS_HISTORY",
        reason: history,
        message: `This asset can't be deleted because ${assetHistoryText(history)}. Retire it instead.`,
      });
    }

    // Retire linked T&T entries (Convex-only write — same as deleteAsset).
    const linkedTT = await ctx.db
      .query("testTagAssets")
      .withIndex("by_organizationId_assetId", (q) => q.eq("organizationId", orgId).eq("assetId", id))
      .collect();
    for (const tt of linkedTT) {
      await ctx.db.patch(tt._id, { status: "RETIRED", isActive: false, updatedAt: now });
    }

    await ctx.db.delete(asset._id);
    await bumpAssetCounters(ctx, orgId, asset, null);

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: orgId,
      action: "DELETE",
      entityType: "asset",
      entityId: id,
      entityName: asset.assetTag,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Deleted asset ${asset.assetTag}`,
      details: { deleted: { assetTag: asset.assetTag } },
      assetId: id,
      createdAt: now,
    });

    return { id };
  },
});

// Patchable asset fields (mirrors convex/assets.ts assetSet — kept local so a CRUD
// regen of assets.ts can't clobber the native-write path). Reused by updateNative.
const assetSet = v.object({
  modelId: v.optional(v.string()),
  assetTag: v.optional(v.string()),
  serialNumber: v.optional(v.string()),
  customName: v.optional(v.string()),
  status: v.optional(enums.AssetStatus),
  condition: v.optional(enums.AssetCondition),
  purchaseDate: v.optional(v.number()),
  purchasePrice: v.optional(v.number()),
  purchaseSupplier: v.optional(v.string()),
  supplierId: v.optional(v.string()),
  purchaseOrderNumber: v.optional(v.string()),
  supplierOrderId: v.optional(v.string()),
  ownerUserId: v.optional(v.string()),
  ownerName: v.optional(v.string()),
  warrantyExpiry: v.optional(v.number()),
  notes: v.optional(v.string()),
  locationId: v.optional(v.string()),
  customFieldValues: v.optional(v.any()),
  lastTestAndTagDate: v.optional(v.number()),
  nextTestAndTagDate: v.optional(v.number()),
  barcode: v.optional(v.string()),
  qrCode: v.optional(v.string()),
  images: v.optional(v.array(v.string())),
  tags: v.optional(v.array(v.string())),
  isActive: v.optional(v.boolean()),
  createdAt: v.optional(v.number()),
  updatedAt: v.optional(v.number()),
  kitId: v.optional(v.string()),
  parentAssetId: v.optional(v.string()),
});
// `status` / `isActive` are never cleared: Retire and Reinstate own them (and `assertNoRetireBypass` checks the result anyway).
const ASSET_NEVER_CLEAR = new Set(["id", "organizationId", "modelId", "assetTag", "status", "isActive"]);

/** A `clear` list that removes the location (a clear wins over a `set` of the same key). */
const clearsLocation = (clear: readonly string[]): boolean => clear.includes("locationId");

/**
 * createNative — insert an asset with the dup-tag guard + CREATE audit in ONE
 * transaction. RBAC(asset,create). The dup guard (by_organizationId_assetTag) and
 * the audit are atomic with the insert, closing the check-then-write race two
 * concurrent creates of the same tag would otherwise hit. There is no server action
 * in this path anymore — `useAssetWrites().create` (src/hooks/use-asset-writes.ts)
 * calls this mutation directly from the browser after `assetSchema.parse()` +
 * custom-field resolution client-side; `assertAssetFields` re-enforces the same
 * string-length/price bounds here so a caller invoking the mutation directly (valid
 * session, bypassing the UI) can't skip them (R-8.6.1/R-8.6.2). Throws
 * ConvexError({code:"DUPLICATE_ASSET_TAG"}) → mapped to UserFacingError by the caller.
 */
export const createNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(),
    organizationId: v.string(),
    modelId: v.string(),
    assetTag: v.string(),
    serialNumber: v.optional(v.string()),
    customName: v.optional(v.string()),
    status: v.optional(enums.AssetStatus),
    condition: v.optional(enums.AssetCondition),
    purchaseDate: v.optional(v.number()),
    purchasePrice: v.optional(v.number()),
    purchaseSupplier: v.optional(v.string()),
    supplierId: v.optional(v.string()),
    purchaseOrderNumber: v.optional(v.string()),
    supplierOrderId: v.optional(v.string()),
    ownerUserId: v.optional(v.string()),
    ownerName: v.optional(v.string()),
    warrantyExpiry: v.optional(v.number()),
    notes: v.optional(v.string()),
    locationId: v.optional(v.string()),
    customFieldValues: v.optional(v.any()),
    lastTestAndTagDate: v.optional(v.number()),
    nextTestAndTagDate: v.optional(v.number()),
    barcode: v.optional(v.string()),
    qrCode: v.optional(v.string()),
    images: v.optional(v.array(v.string())),
    tags: v.optional(v.array(v.string())),
    isActive: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    kitId: v.optional(v.string()),
    parentAssetId: v.optional(v.string()),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, args) => {
    const { actor: suppliedActor, auditId, ...fields } = args;
    await assertWritesEnabled(ctx, "asset"); // browser-direct kill-switch
    await enforceBrowserWriteLimit(ctx); // per-user browser-direct budget
    await requireOrgPermission(ctx, fields.organizationId, "asset", "create");
    const actor = await resolveActor(ctx, suppliedActor);

    // dup-id guard (by_cuid is GLOBAL + non-unique) — a replayed/duplicate client cuid
    // inserts a 2nd `assets` row that later crashes every `by_cuid(...).unique()` reader
    // (kit add, checkout, detail). Mirrors bulkAssetsWrites/kitWrites createNative.
    const dupId = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", fields.id)).first();
    if (dupId) throw new ConvexError({ code: "DUPLICATE_ASSET", message: "Asset already exists." });
    assertAssetFields(fields);

    const dup = await ctx.db
      .query("assets")
      .withIndex("by_organizationId_assetTag", (q) =>
        q.eq("organizationId", fields.organizationId).eq("assetTag", fields.assetTag),
      )
      .first();
    if (dup) {
      throw new ConvexError({
        code: "DUPLICATE_ASSET_TAG",
        message: `Asset tag "${fields.assetTag}" already exists.`,
      });
    }

    // Org-validate every client-supplied FK (by_cuid is GLOBAL — the referenced row
    // could belong to another org; the service-token read path never re-checks).
    await assertRefInOrg(ctx, "models", fields.modelId, fields.organizationId);
    if (fields.locationId) await assertRefInOrg(ctx, "locations", fields.locationId, fields.organizationId);
    if (fields.supplierId) await assertRefInOrg(ctx, "suppliers", fields.supplierId, fields.organizationId);
    if (fields.supplierOrderId) await assertRefInOrg(ctx, "supplierOrders", fields.supplierOrderId, fields.organizationId);
    if (fields.ownerUserId) await assertMemberInOrg(ctx, fields.organizationId, fields.ownerUserId);
    if (fields.parentAssetId) await assertRefInOrg(ctx, "assets", fields.parentAssetId, fields.organizationId);
    if (fields.kitId) await assertRefInOrg(ctx, "kits", fields.kitId, fields.organizationId);

    // No timestamps from the caller (API / MCP) = now, never the epoch (it printed "1 Jan 1970").
    fields.createdAt ??= fields.updatedAt ?? Date.now();
    fields.updatedAt ??= fields.createdAt;
    await ctx.db.insert("assets", fields);
    await stampLocationMovement(ctx, fields.organizationId, null, fields.locationId ?? null, fields.createdAt ?? fields.updatedAt ?? 0);
    await bumpAssetCounters(ctx, fields.organizationId, null, fields);
    const createNow = fields.createdAt ?? fields.updatedAt ?? 0;
    // Advance the asset-tag counter + auto-register T&T (parity with createAsset).
    await reserveAssetTagCounter(ctx, fields.organizationId, 1, createNow);
    await registerAssetTestTag(ctx, {
      organizationId: fields.organizationId, assetId: fields.id, assetTag: fields.assetTag,
      serialNumber: fields.serialNumber, modelId: fields.modelId,
    }, createNow);

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: fields.organizationId,
      action: "CREATE",
      entityType: "asset",
      entityId: fields.id,
      entityName: fields.assetTag,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Created asset ${fields.assetTag}`,
      details: { created: { assetTag: fields.assetTag, modelId: fields.modelId } },
      assetId: fields.id,
      createdAt: fields.createdAt ?? fields.updatedAt ?? 0,
    });

    return { id: fields.id };
  },
});

/**
 * updateNative — apply a set/clear patch (the patchAsset clear-to-null pattern) with
 * the tag-change dup guard + UPDATE audit, all in one transaction. RBAC(asset,update).
 * `useAssetWrites().update` runs `assetSchema.parse()` + custom-field validation and
 * builds the set/clear patch client-side before calling this mutation directly (no
 * server action in this path); `assertAssetFields` re-enforces the same bounds on
 * `set` here so a direct-mutation caller can't skip them (R-8.6.1/R-8.6.2).
 */
export const updateNative = mutation({
  // `undoable` is false when nothing tracked changed (no snapshot was written).
  returns: v.object({ id: v.string(), undoable: v.boolean() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    set: assetSet,
    clear: v.array(v.string()),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, set, clear, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "asset"); // browser-direct kill-switch
    await enforceBrowserWriteLimit(ctx); // per-user browser-direct budget
    await requireOrgPermission(ctx, orgId, "asset", "update");
    const actor = await resolveActor(ctx, suppliedActor);

    const doc = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!doc) throw new ConvexError("Asset not found: " + id);
    if (doc.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");
    assertAssetFields(set);
    const effective = (k: "purchaseDate" | "warrantyExpiry") => (clear.includes(k) ? undefined : (set[k] ?? doc[k]));
    assertWarrantyOrder(effective("purchaseDate"), effective("warrantyExpiry"));

    // DUP GUARD only when the tag changed (mirrors updateAsset).
    if (set.assetTag && set.assetTag !== doc.assetTag) {
      const dup = await ctx.db
        .query("assets")
        .withIndex("by_organizationId_assetTag", (q) =>
          q.eq("organizationId", orgId).eq("assetTag", set.assetTag!),
        )
        .first();
      if (dup && dup.id !== id) {
        throw new ConvexError({
          code: "DUPLICATE_ASSET_TAG",
          message: `Asset tag "${set.assetTag}" already exists.`,
        });
      }
    }

    // Org-validate any client-supplied FK present in the sanitized `set` (by_cuid is
    // GLOBAL — a member of org A must not point their asset at org B's model/location/…).
    if (typeof set.modelId === "string") await assertRefInOrg(ctx, "models", set.modelId, orgId);
    if (typeof set.locationId === "string") await assertRefInOrg(ctx, "locations", set.locationId, orgId);
    if (typeof set.supplierId === "string") await assertRefInOrg(ctx, "suppliers", set.supplierId, orgId);
    if (typeof set.supplierOrderId === "string") await assertRefInOrg(ctx, "supplierOrders", set.supplierOrderId, orgId);
    if (typeof set.ownerUserId === "string") await assertMemberInOrg(ctx, orgId, set.ownerUserId);
    if (typeof set.parentAssetId === "string") await assertRefInOrg(ctx, "assets", set.parentAssetId, orgId);
    if (typeof set.kitId === "string") await assertRefInOrg(ctx, "kits", set.kitId, orgId);

    // Apply set (+ clear-to-null) — the patchAsset pattern. Stamp updatedAt from the
    // mutation `now` (the client `set` omits it; parity with the old updateAsset).
    const setWithTs = { ...set, updatedAt: now };
    // The doc this edit RESULTS in (set, then clear): the retire guard compares it to the stored one, so no
    // combination of `set` / `clear` can reinstate or retire an asset.
    const after = { ...doc, ...setWithTs } as Record<string, unknown>;
    for (const k of clear) if (!ASSET_NEVER_CLEAR.has(k)) delete after[k];
    assertNoRetireBypass(doc, after);
    // `lastMovementAt`: a set locationId moves it; clearing it (unless that key is protected) removes it.
    await stampLocationMovement(ctx, orgId, doc.locationId, clearsLocation(clear) ? null : set.locationId, now);
    if (clear.length === 0) {
      await ctx.db.patch(doc._id, setWithTs);
      await bumpAssetCounters(ctx, orgId, doc, { ...doc, ...setWithTs });
    } else {
      const { _id, _creationTime, ...rest } = doc;
      const merged: Record<string, unknown> = { ...rest, ...setWithTs };
      for (const k of clear) {
        if (ASSET_NEVER_CLEAR.has(k)) continue;
        delete merged[k];
      }
      await ctx.db.replace(doc._id, merged as typeof rest);
      await bumpAssetCounters(ctx, orgId, doc, merged);
    }

    const finalTag = set.assetTag ?? doc.assetTag;
    // The audit row IS the exact-Undo snapshot of what this edit changed (`undoUpdateNative`).
    // absent tags / images / custom fields == empty (the sheet always sends them), on BOTH sides
    const emptyDefaults = (r: Record<string, unknown>) => ({ ...r, tags: r.tags ?? [], images: r.images ?? [], customFieldValues: r.customFieldValues ?? {} });
    const diff = diffFields(emptyDefaults(doc), emptyDefaults(after), EDIT_TRACKED_FIELDS);
    if (diff) {
      await recordFieldEdit(ctx, {
        orgId, entityType: "asset", entityId: id, entityName: finalTag, auditId, actor, now,
        summary: `Updated asset ${finalTag}`, diff, links: { assetId: id },
      });
    } else {
      await writeActivityLog(ctx, {
        id: auditId, organizationId: orgId, action: "UPDATE", entityType: "asset", entityId: id, entityName: finalTag,
        userId: actor.userId, userName: actor.userName, summary: `Updated asset ${finalTag}`, assetId: id, createdAt: now,
      });
    }

    // Auto-register/reconcile T&T if the (new) model requires it (parity: updateAsset
    // runs the full backfill when the model requires T&T).
    const modelId = set.modelId ?? doc.modelId;
    const model = await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", modelId)).first();
    if (model && model.organizationId === orgId && model.requiresTestAndTag === true) {
      await backfillTestTagAssetsCore(ctx, orgId, now);
    }

    return { id, undoable: diff != null };
  },
});

/** The fields an edit can change and an Undo can restore (not system stamps or links). */
const EDIT_TRACKED_FIELDS = [
  "assetTag", "serialNumber", "customName", "status", "condition", "purchaseDate", "purchasePrice",
  "purchaseSupplier", "supplierId", "purchaseOrderNumber", "supplierOrderId", "ownerUserId", "ownerName", "warrantyExpiry", "notes",
  "locationId", "customFieldValues", "barcode", "images", "tags", "isActive",
] as const;

/**
 * undoUpdateNative — the exact reverse of ONE `updateNative`, addressed by its `auditId`.
 * Ids only: the prior values of the fields that edit changed come from its own audit row;
 * it refuses (changing nothing) if any of them changed since, for another author, once
 * used, or past the window (`fieldEditUndo`). A tag restored must still be unique.
 */
export const undoUpdateNative = mutation({
  returns: v.object({ restored: v.array(v.string()) }),
  args: { id: v.string(), orgId: v.string(), auditId: v.string(), actor: actorValidator, now: v.number() },
  handler: async (ctx, { id, orgId, auditId, actor: suppliedActor, now }) => {
    await assertWritesEnabled(ctx, "asset");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "asset", "update");
    const actor = await resolveActor(ctx, suppliedActor);
    const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    return undoFieldEdit(ctx, {
      orgId, entityType: "asset", entityId: id, entityName: asset?.assetTag ?? id, auditId, actor, now,
      load: async () => (asset && asset.organizationId === orgId ? asset : null),
      apply: async (doc, plan) => {
        const tag = plan.set.assetTag;
        if (typeof tag === "string" && tag !== doc.assetTag) {
          const dup = await ctx.db.query("assets").withIndex("by_organizationId_assetTag", (q) => q.eq("organizationId", orgId).eq("assetTag", tag)).first();
          if (dup && dup.id !== id) throw new ConvexError({ code: "DUPLICATE_ASSET_TAG", message: `Asset tag "${tag}" is used by another asset now.` });
        }
        const patch = { ...plan.set, ...Object.fromEntries(plan.clear.map((k) => [k, undefined])), updatedAt: now };
        await ctx.db.patch(doc._id, patch);
        await bumpAssetCounters(ctx, orgId, doc, { ...doc, ...patch });
      },
    });
  },
});

const actorLog = async (ctx: MutationCtx, a: { orgId: string; actor: Actor; auditId: string; now: number; id: string; assetTag: string; modelId: string }) => {
  await writeActivityLog(ctx, {
    id: a.auditId, organizationId: a.orgId, action: "CREATE", entityType: "asset", entityId: a.id,
    entityName: a.assetTag, userId: a.actor.userId, userName: a.actor.userName,
    summary: `Created asset ${a.assetTag}`, details: { created: { assetTag: a.assetTag, modelId: a.modelId } },
    assetId: a.id, createdAt: a.now,
  });
};

/**
 * createManyNative — batch asset create (browser-direct). Insert N assets with a
 * per-asset dup-tag guard + counter bumps + tag-counter advance(N) + per-asset T&T
 * auto-register + one CREATE audit per asset, atomic. Each asset carries its own
 * client-minted id + auditId. RBAC(asset,create). Mirrors createAssets.
 */
export const createManyNative = mutation({
  returns: v.object({ ids: v.array(v.string()) }),
  args: {
    orgId: v.string(),
    now: v.number(),
    actor: actorValidator,
    assets: v.array(v.object({
      id: v.string(),
      auditId: v.string(),
      modelId: v.string(),
      assetTag: v.string(),
      serialNumber: v.optional(v.string()),
      customName: v.optional(v.string()),
      status: v.optional(enums.AssetStatus),
      condition: v.optional(enums.AssetCondition),
      purchaseDate: v.optional(v.number()),
      purchasePrice: v.optional(v.number()),
      purchaseSupplier: v.optional(v.string()),
      supplierId: v.optional(v.string()),
      purchaseOrderNumber: v.optional(v.string()),
      supplierOrderId: v.optional(v.string()),
      ownerUserId: v.optional(v.string()),
      ownerName: v.optional(v.string()),
      warrantyExpiry: v.optional(v.number()),
      notes: v.optional(v.string()),
      locationId: v.optional(v.string()),
      customFieldValues: v.optional(v.any()),
      barcode: v.optional(v.string()),
      qrCode: v.optional(v.string()),
      images: v.optional(v.array(v.string())),
      tags: v.optional(v.array(v.string())),
      isActive: v.optional(v.boolean()),
    })),
  },
  handler: async (ctx, { orgId, now, actor: suppliedActor, assets }) => {
    await assertWritesEnabled(ctx, "asset");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "asset", "create");
    const actor = await resolveActor(ctx, suppliedActor);
    if (assets.length === 0) throw new ConvexError("No assets to create");

    const ids: string[] = [];
    for (const a of assets) {
      const dupId = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", a.id)).first();
      if (dupId) throw new ConvexError({ code: "DUPLICATE_ASSET", message: `Asset already exists: ${a.id}` });
      assertAssetFields(a);
      const dup = await ctx.db.query("assets")
        .withIndex("by_organizationId_assetTag", (q) => q.eq("organizationId", orgId).eq("assetTag", a.assetTag)).first();
      if (dup) throw new ConvexError({ code: "DUPLICATE_ASSET_TAG", tag: a.assetTag, message: `Asset tag "${a.assetTag}" already exists.` });
      // Org-validate the client-supplied FKs (by_cuid is GLOBAL — cross-org refs leak).
      await assertRefInOrg(ctx, "models", a.modelId, orgId);
      if (a.locationId) await assertRefInOrg(ctx, "locations", a.locationId, orgId);
      if (a.supplierId) await assertRefInOrg(ctx, "suppliers", a.supplierId, orgId);
      if (a.supplierOrderId) await assertRefInOrg(ctx, "supplierOrders", a.supplierOrderId, orgId);
      if (a.ownerUserId) await assertMemberInOrg(ctx, orgId, a.ownerUserId);
      const { auditId: _auditId, ...assetFields } = a;
      const fields = { ...assetFields, organizationId: orgId, createdAt: now, updatedAt: now };
      await ctx.db.insert("assets", fields);
      await stampLocationMovement(ctx, orgId, null, fields.locationId ?? null, now);
      await bumpCountersForTable(ctx, "assets", null, fields);
      await registerAssetTestTag(ctx, { organizationId: orgId, assetId: a.id, assetTag: a.assetTag, serialNumber: a.serialNumber, modelId: a.modelId }, now);
      await actorLog(ctx, { orgId, actor, auditId: a.auditId, now, id: a.id, assetTag: a.assetTag, modelId: a.modelId });
      ids.push(a.id);
    }
    // Advance the tag counter once for the whole batch.
    await reserveAssetTagCounter(ctx, orgId, assets.length, now);
    return { ids };
  },
});

/**
 * bulkUpdateNative — apply a shared set/clear patch to N assets (status/condition/
 * location bulk-bar), per-row org re-check + counter bumps. RBAC(asset,update).
 * No audit (parity — bulkUpdateAssets logged none). Returns the count applied.
 */
export const bulkUpdateNative = mutation({
  returns: v.object({ count: v.number() }),
  // Restricted to the 3 bulk-bar fields (status/condition/location) — NOT the full
  // assetSet, so a browser caller can't bulk-change assetTag/modelId/tags/… and
  // bypass the dup-tag / T&T invariants (codex).
  args: {
    orgId: v.string(),
    ids: v.array(v.string()),
    // No RETIRED (and no SOLD, the sale flow's): Retire and Reinstate are the only paths across it.
    set: v.object({ status: v.optional(v.union(v.literal("AVAILABLE"), v.literal("CHECKED_OUT"), v.literal("IN_MAINTENANCE"), v.literal("RESERVED"), v.literal("LOST"))), condition: v.optional(enums.AssetCondition), locationId: v.optional(v.string()) }),
    clear: v.array(v.literal("locationId")),
    now: v.number(),
  },
  handler: async (ctx, { orgId, ids, set, clear, now }) => {
    await assertWritesEnabled(ctx, "asset");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "asset", "update");
    if (ids.length === 0) throw new ConvexError("Nothing selected");
    if (Object.keys(set).length === 0 && clear.length === 0) throw new ConvexError("No changes specified");

    // Org-validate the one client-supplied FK in the shared set (by_cuid is GLOBAL).
    if (set.locationId) await assertRefInOrg(ctx, "locations", set.locationId, orgId);

    const patch = { ...set, updatedAt: now };
    let count = 0;
    const moves = new LocationMovements();
    for (const id of ids) {
      const doc = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).first();
      if (!doc || doc.organizationId !== orgId) continue; // per-item org re-check (by_cuid is GLOBAL)
      // A retired unit can't be moved out of RETIRED by a bulk status change (and nothing moves into it).
      assertNoRetireBypass(doc, { ...doc, ...patch });
      moves.record(doc.locationId, clearsLocation(clear) ? null : set.locationId);
      if (clear.length === 0) {
        await ctx.db.patch(doc._id, patch);
        await bumpAssetCounters(ctx, orgId, doc, { ...doc, ...patch });
      } else {
        const { _id, _creationTime, ...rest } = doc;
        const merged: Record<string, unknown> = { ...rest, ...patch };
        for (const k of clear) { if (ASSET_NEVER_CLEAR.has(k)) continue; delete merged[k]; }
        await ctx.db.replace(doc._id, merged as typeof rest);
        await bumpAssetCounters(ctx, orgId, doc, merged);
      }
      count++;
    }
    await moves.flush(ctx, orgId, now);
    return { count };
  },
});

/**
 * bulkTagNative — APPEND tags to N assets (union into each asset's existing tags),
 * per-row org re-check, idempotent. RBAC(asset,update). No counter/audit (parity).
 */
export const bulkTagNative = mutation({
  returns: v.object({ count: v.number() }),
  args: { orgId: v.string(), ids: v.array(v.string()), tags: v.array(v.string()), now: v.number() },
  handler: async (ctx, { orgId, ids, tags, now }) => {
    await assertWritesEnabled(ctx, "asset");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "asset", "update");
    if (ids.length === 0) throw new ConvexError("Nothing selected");
    const add = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
    if (add.length === 0) throw new ConvexError("No tags entered");
    let count = 0;
    for (const id of ids) {
      const doc = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).first();
      if (!doc || doc.organizationId !== orgId) continue;
      count++;
      const existing = doc.tags ?? [];
      const merged = [...new Set([...existing, ...add])];
      if (merged.length === existing.length) continue; // all present
      await ctx.db.patch(doc._id, { tags: merged, updatedAt: now });
    }
    return { count };
  },
});

export const agentOps: AgentOpsAnnotations = {
  archiveNative: { danger: "high" },
  // Makes retired gear bookable again (stock-affecting), so `high` (needs `confirm`); reversible.
  reinstateNative: { danger: "high" },
  // Reverses ONE retire / reinstate from its own audit row; changes status back.
  undoRetireNative: { danger: "medium" },
  // Reverses ONE edit from its own audit row (exact, windowed, author-only, once).
  undoUpdateNative: { danger: "medium" },
  bulkTagNative: { danger: "medium" },
  // Bulk-changes status/condition/location across N assets at once — can move
  // many assets' availability at scale (§9 bulk-destructive), unlike bulkTagNative.
  bulkUpdateNative: { danger: "high" },
  createManyNative: { danger: "medium" },
  createNative: { danger: "medium" },
  deleteNative: { danger: "high" },
  updateNative: { danger: "medium" },
  updateNotesNative: { danger: "low" },
};
