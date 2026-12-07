import { z } from "zod";

/**
 * Kit accessory (Default/Optional extra a kit ships with). Mirrors the server bounds in
 * `convex/kitAccessoriesWrites.ts` (1–999 whole units, name ≤ 120, notes ≤ 500): the Convex
 * mutation re-checks them because the client parse is bypassable (R-8.6.2).
 * Exactly one of `bulkAssetId` (stock) / `name` (free text, no stock).
 */
const KIT_ACCESSORY_MAX_QTY = 999;
const KIT_ACCESSORY_NAME_MAX = 120;
const KIT_ACCESSORY_NOTES_MAX = 500;

const kitAccessoryBase = z.object({
  bulkAssetId: z.string().min(1).optional(),
  name: z.string().trim().min(1, "Name is required").max(KIT_ACCESSORY_NAME_MAX).optional(),
  quantity: z.coerce.number().int().min(1, "Quantity must be at least 1").max(KIT_ACCESSORY_MAX_QTY),
  inclusion: z.enum(["DEFAULT", "OPTIONAL"]),
  notes: z.string().max(KIT_ACCESSORY_NOTES_MAX).optional(),
});

export const kitAccessoryAddSchema = kitAccessoryBase
  .extend({ inclusion: kitAccessoryBase.shape.inclusion.default("DEFAULT") })
  .refine((v) => (v.bulkAssetId ? 1 : 0) + (v.name ? 1 : 0) === 1, {
    message: "Pick a stock item or type a name, not both",
    path: ["name"],
  });

/** The editable fields only: which accessory it is never changes. Derived from the add shape (R-3.1). */
export const kitAccessoryUpdateSchema = kitAccessoryBase.pick({ quantity: true, inclusion: true, notes: true }).partial();
