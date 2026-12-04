"use client";

import { useMutation } from "convex/react";
import type { z } from "zod";
import { createId } from "@paralleldrive/cuid2";
import { useSession, useActiveOrganization } from "@/lib/auth-client";
import { api } from "../../convex/_generated/api";
import { kitSchema, type KitFormValues } from "@/lib/validations/kit";
import type { contentsPayload } from "@/lib/kit-contents";

const blank = (s: string | undefined) => s || undefined;
const dateMs = (d: Date | undefined) => (d ? new Date(d).getTime() : undefined);

/** The optional fields a form can leave blank, as the server takes them (blank = undefined). ONE copy for create, update and edit. */
function optionalKitFields(p: z.output<typeof kitSchema>) {
  return {
    description: blank(p.description), categoryId: blank(p.categoryId), locationId: blank(p.locationId),
    weight: p.weight, caseType: blank(p.caseType), caseDimensions: blank(p.caseDimensions),
    notes: blank(p.notes), purchaseDate: dateMs(p.purchaseDate), purchasePrice: p.purchasePrice,
    xeroAccountCode: blank(p.xeroAccountCode),
  };
}

/**
 * Browser-direct KIT writes (Phase 3 — replaces createKit/updateKit/updateKitNotes/
 * archiveKit/deleteKit + the member add/remove server actions). Each calls the
 * guarded `api.kitWrites.*` mutation with the caller-minted id/auditId/now + the
 * verified actor. create/update run kitSchema.parse (form zodResolver validates the
 * main flow; this guards other callers + strips unknown keys). Kit detail reads
 * reactively (kitDetail.bundle), so writes refresh via the subscription.
 */
export function useKitWrites() {
  const { data: session } = useSession();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;

  const createM = useMutation(api.kitWrites.createNative);
  const createWithContentsM = useMutation(api.kitWrites.createWithContentsNative);
  const updateM = useMutation(api.kitWrites.updateNative);
  const notesM = useMutation(api.kitWrites.updateNotesNative);
  const archiveM = useMutation(api.kitWrites.archiveNative);
  const deleteM = useMutation(api.kitWrites.deleteNative);
  const addSerM = useMutation(api.kitWrites.addSerializedItemsNative);
  const removeSerM = useMutation(api.kitWrites.removeSerializedItemNative);
  const addBulkM = useMutation(api.kitWrites.addBulkItemNative);
  const removeBulkM = useMutation(api.kitWrites.removeBulkItemNative);
  const editM = useMutation(api.kitWrites.editNative);
  const undoEditM = useMutation(api.kitWrites.undoEditNative);
  const undoCreateM = useMutation(api.kitWrites.undoCreateNative);
  const undoArchiveM = useMutation(api.kitUndoWrites.undoArchiveNative);
  const undoRemoveM = useMutation(api.kitUndoWrites.undoRemoveNative);
  const reinstateM = useMutation(api.kitUndoWrites.reinstateNative);
  const undoReinstateM = useMutation(api.kitUndoWrites.undoReinstateNative);
  const markCompleteM = useMutation(api.kitWrites.markCompleteNative);
  const undoMarkCompleteM = useMutation(api.kitWrites.undoMarkCompleteNative);

  const actor = () => ({ userId: session?.user.id ?? "", userName: session?.user.name ?? "" });
  const requireOrg = (): string => {
    if (!orgId) throw new Error("No active organization");
    return orgId;
  };

  return {
    /**
     * Creates the kit; with `contents` (the sheet's Contents rows) the kit and every member are ONE all-or-nothing
     * write whose Undo is the same `undoCreate` (it takes the members back too).
     */
    create: async (data: KitFormValues, contents?: ReturnType<typeof contentsPayload>): Promise<{ id: string; auditId: string }> => {
      const org = requireOrg();
      const p = kitSchema.parse(data);
      const id = createId();
      const auditId = createId();
      const now = Date.now();
      const args = {
        id, organizationId: org, name: p.name, assetTag: p.assetTag, ...optionalKitFields(p),
        status: p.status, condition: p.condition,
        image: blank(p.image), images: p.images,
        barcode: p.assetTag, qrCode: p.assetTag, isActive: p.isActive, tags: p.tags, checkMode: p.checkMode,
        createdAt: now, updatedAt: now, actor: actor(), auditId,
      };
      if (contents && contents.serialized.length + contents.bulk.length > 0) await createWithContentsM({ ...args, ...contents });
      else await createM(args);
      return { id, auditId };
    },
    update: async (id: string, data: KitFormValues): Promise<{ id: string }> => {
      const org = requireOrg();
      const p = kitSchema.parse(data);
      await updateM({
        id, orgId: org, patch: {
          name: p.name, assetTag: p.assetTag, ...optionalKitFields(p),
          status: p.status, condition: p.condition,
          image: blank(p.image), images: p.images, isActive: p.isActive, tags: p.tags,
          checkMode: p.checkMode, updatedAt: Date.now(),
        },
        actor: actor(), auditId: createId(), now: Date.now(),
      });
      return { id };
    },
    /**
     * The Kit sheet's save: sets the filled fields and CLEARS the blank optional ones (the old `update` could not
     * clear), so a blank box means blank. Never touches status, photos or flags. Returns the audit id the toast's
     * Undo takes (`undoEdit`) and whether anything changed.
     */
    edit: async (id: string, data: KitFormValues): Promise<{ id: string; changed: boolean; auditId: string }> => {
      const p = kitSchema.parse(data);
      const auditId = createId();
      const set: Record<string, unknown> = { name: p.name, assetTag: p.assetTag, condition: p.condition, checkMode: p.checkMode, tags: p.tags };
      const optional: Record<string, unknown> = optionalKitFields(p);
      const clear: string[] = [];
      for (const [k, val] of Object.entries(optional)) (val === undefined ? clear.push(k) : (set[k] = val));
      const r = await editM({ orgId: requireOrg(), id, set: set as never, clear, actor: actor(), auditId, now: Date.now() });
      return { ...r, auditId };
    },
    /** Exactly reverses `edit` (ids only). */
    undoEdit: async (id: string, auditId: string): Promise<{ id: string }> => {
      return await undoEditM({ orgId: requireOrg(), id, auditId, now: Date.now(), actor: actor() });
    },
    /** Exactly reverses a `create` (ids only; refused once the kit has members, jobs, photos, checks or edits). */
    undoCreate: async (id: string, auditId: string): Promise<{ id: string }> => {
      return await undoCreateM({ orgId: requireOrg(), id, auditId, now: Date.now(), actor: actor() });
    },
    /** Clears the reported-missing marker. Returns the audit id the toast's Undo takes. */
    markComplete: async (id: string): Promise<{ id: string; changed: boolean; auditId: string }> => {
      const auditId = createId();
      const r = await markCompleteM({ orgId: requireOrg(), id, auditId, now: Date.now(), actor: actor() });
      return { ...r, auditId };
    },
    /** Exactly reverses `markComplete` (ids only). */
    undoMarkComplete: async (id: string, auditId: string): Promise<{ id: string }> => {
      return await undoMarkCompleteM({ orgId: requireOrg(), id, auditId, now: Date.now(), actor: actor() });
    },
    updateNotes: async (id: string, notes: string): Promise<{ ok: boolean }> => {
      const org = requireOrg();
      return await notesM({ id, orgId: org, notes: notes || null, actor: actor(), auditId: createId(), now: Date.now() });
    },
    /** Retire. `auditId` is the handle `undoArchive` takes (it restores the kit and every released member). */
    archive: async (id: string): Promise<{ id: string; auditId: string }> => {
      const org = requireOrg();
      const auditId = createId();
      const r = await archiveM({ id, orgId: org, actor: actor(), auditId, now: Date.now() });
      return { ...r, auditId };
    },
    undoArchive: async (id: string, auditId: string): Promise<{ id: string; restored: number }> =>
      await undoArchiveM({ orgId: requireOrg(), id, auditId, now: Date.now(), actor: actor() }),
    /** Reinstate a retired kit; `auditId` is the handle `undoReinstate` takes. */
    reinstate: async (id: string): Promise<{ id: string; changed: boolean; auditId: string }> => {
      const auditId = createId();
      const r = await reinstateM({ orgId: requireOrg(), id, auditId, now: Date.now(), actor: actor() });
      return { ...r, auditId };
    },
    undoReinstate: async (id: string, auditId: string): Promise<{ id: string }> =>
      await undoReinstateM({ orgId: requireOrg(), id, auditId, now: Date.now(), actor: actor() }),
    /** Exactly reverses ONE remove-from-kit (asset or bulk row), from that write's own audit row. */
    undoRemove: async (kitId: string, auditId: string): Promise<{ id: string; restored: number }> =>
      await undoRemoveM({ orgId: requireOrg(), kitId, auditId, now: Date.now(), actor: actor() }),
    remove: async (id: string): Promise<{ id: string }> => {
      const org = requireOrg();
      return await deleteM({ id, orgId: org, actor: actor(), auditId: createId(), now: Date.now() });
    },
    addSerializedItems: async (kitId: string, items: Array<{ assetId: string; position?: string }>): Promise<{ ids: string[] }> => {
      const org = requireOrg();
      return await addSerM({ orgId: org, kitId, items: items.map((i) => ({ assetId: i.assetId, position: i.position || undefined })), actor: actor(), auditId: createId(), now: Date.now() });
    },
    removeSerializedItem: async (kitId: string, assetId: string): Promise<{ id: string; auditId: string }> => {
      const org = requireOrg();
      const auditId = createId();
      const r = await removeSerM({ orgId: org, kitId, assetId, actor: actor(), auditId, now: Date.now() });
      return { ...r, auditId };
    },
    addBulkItem: async (kitId: string, data: { bulkAssetId: string; quantity: number; position?: string; notes?: string }): Promise<{ id: string }> => {
      const org = requireOrg();
      return await addBulkM({ orgId: org, kitId, bulkAssetId: data.bulkAssetId, quantity: data.quantity, position: data.position || undefined, notes: data.notes || undefined, actor: actor(), auditId: createId(), now: Date.now() });
    },
    removeBulkItem: async (kitId: string, bulkItemId: string): Promise<{ bulkAssetId: string; auditId: string }> => {
      const org = requireOrg();
      const auditId = createId();
      const r = await removeBulkM({ orgId: org, kitId, bulkItemId, actor: actor(), auditId, now: Date.now() });
      return { ...r, auditId };
    },
  };
}
