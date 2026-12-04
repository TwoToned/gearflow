import { z } from "zod";

import { blankableNumber } from "./blankable";

export const assetSchema = z.object({
  modelId: z.string().min(1, "Model is required"),
  assetTag: z.string().min(1, "Asset tag is required").max(50),
  serialNumber: z.string().max(100).optional(),
  customName: z.string().max(200).optional(),
  status: z.enum(["AVAILABLE", "CHECKED_OUT", "IN_MAINTENANCE", "RETIRED", "LOST", "RESERVED", "SOLD"]).default("AVAILABLE"),
  condition: z.enum(["NEW", "GOOD", "FAIR", "POOR", "DAMAGED"]).default("NEW"),
  purchaseDate: z.union([z.literal(""), z.coerce.date()]).optional().transform(v => v === "" ? undefined : v),
  purchasePrice: blankableNumber(z.number().min(0)),
  purchaseSupplier: z.string().max(200).optional(),
  supplierId: z.string().optional(),
  purchaseOrderNumber: z.string().max(100).optional(),
  supplierOrderId: z.string().optional(),
  // Owner: an org member OR free text; both blank = Owned. A member wins on read.
  ownerUserId: z.string().optional(),
  ownerName: z.string().max(200).optional(),
  warrantyExpiry: z.union([z.literal(""), z.coerce.date()]).optional().transform(v => v === "" ? undefined : v),
  notes: z.string().max(2000).optional(),
  locationId: z.string().optional(),
  customFieldValues: z.record(z.string(), z.string()).optional(),
  barcode: z.string().max(100).optional(),
  images: z.array(z.string()).default([]),
  isActive: z.boolean().default(true),
  tags: z.array(z.string()).default([]),
}).superRefine((v, ctx) => {
  // Warranty can't end before the purchase (§9d.4). Both are optional dates by now.
  if (v.purchaseDate && v.warrantyExpiry && v.warrantyExpiry.getTime() < v.purchaseDate.getTime()) {
    ctx.addIssue({ code: "custom", path: ["warrantyExpiry"], message: "Warranty can't end before the purchase date" });
  }
});

export type AssetFormValues = z.input<typeof assetSchema>;

export const bulkAssetSchema = z.object({
  modelId: z.string().min(1, "Model is required"),
  assetTag: z.string().min(1, "Asset tag is required").max(50),
  totalQuantity: z.coerce.number().int().min(0, "Quantity must be 0 or more").default(0),
  purchasePricePerUnit: blankableNumber(z.number().min(0)),
  locationId: z.string().optional(),
  status: z.enum(["ACTIVE", "LOW_STOCK", "OUT_OF_STOCK", "RETIRED"]).default("ACTIVE"),
  notes: z.string().max(2000).optional(),
  isActive: z.boolean().default(true),
  tags: z.array(z.string()).default([]),
});

export type BulkAssetFormValues = z.input<typeof bulkAssetSchema>;

/** Creating bulk stock needs at least one on hand (an edit may take it to 0: out of stock). */
export const bulkAssetCreateSchema = bulkAssetSchema.extend({
  totalQuantity: z.coerce.number().int().min(1, "Quantity must be at least 1"),
});

// ─── Child assets / accessories ──────────────────────────────────────────────

/** Attach a serialised asset as a permanent accessory of a parent asset. */
export const assetSerializedChildSchema = z.object({
  childAssetId: z.string().min(1, "Accessory asset is required"),
  notes: z.string().max(500).optional(),
});

export type AssetSerializedChildFormValues = z.input<typeof assetSerializedChildSchema>;

/** Attach a bulk asset (with quantity + allocation mode) as an accessory. */
export const assetBulkChildSchema = z.object({
  bulkAssetId: z.string().min(1, "Bulk asset is required"),
  quantity: z.coerce.number().int().min(1, "Quantity must be at least 1"),
  // SHIPS_WITH (default): drawn from the live pool at prep/checkout — the
  // shared pool is NOT touched at attach time. DEDICATED: permanently pulled
  // out of the pool now (availableQuantity decremented), restored on detach.
  allocationMode: z.enum(["SHIPS_WITH", "DEDICATED"]).default("SHIPS_WITH"),
  notes: z.string().max(500).optional(),
});

export type AssetBulkChildFormValues = z.input<typeof assetBulkChildSchema>;

/** Attach a bulk asset as a default accessory on a Model — every asset of
 * that model inherits it. Bulk only at the model level; always SHIPS_WITH.
 * Same bulkAssetId/quantity/notes shape as assetBulkChildSchema, minus
 * allocationMode (model-level accessories are always SHIPS_WITH) — derived via
 * `.omit()` (R-8.6.3) rather than re-declared. */
export const modelBulkAccessorySchema = assetBulkChildSchema.omit({ allocationMode: true }).extend({
  // DEFAULT (default): auto-attaches when the model is added to a project (PM may
  // deselect per line). OPTIONAL: never auto-attaches — offered in the add-time
  // picker (issue #794).
  inclusion: z.enum(["DEFAULT", "OPTIONAL"]).default("DEFAULT"),
});

export type ModelBulkAccessoryFormValues = z.input<typeof modelBulkAccessorySchema>;

/** Patch form for an existing model accessory — quantity/inclusion/notes only
 * (bulkAssetId is immutable after creation; remove+re-add to change it). */
export const modelBulkAccessoryUpdateSchema = modelBulkAccessorySchema.omit({ bulkAssetId: true }).partial();

export type ModelBulkAccessoryUpdateFormValues = z.input<typeof modelBulkAccessoryUpdateSchema>;

/** A free-text (not-in-inventory) accessory every unit of a model ships with.
 *  Mirrored server-side by convex/modelCustomAccessoriesWrites.ts. */
export const modelCustomAccessorySchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  quantity: z.coerce.number().int("Must be a whole number").min(1).max(1000),
  inclusion: z.enum(["DEFAULT", "OPTIONAL"]).default("DEFAULT"),
  notes: z.string().max(500).optional(),
});

export type ModelCustomAccessoryFormValues = z.input<typeof modelCustomAccessorySchema>;

export const locationSchema = z.object({
  name: z.string().min(1, "Name is required").max(200),
  address: z.string().max(500).optional(),
  latitude: z.union([z.null(), z.coerce.number()]).optional(),
  longitude: z.union([z.null(), z.coerce.number()]).optional(),
  type: z.enum(["WAREHOUSE", "VENUE", "VEHICLE", "OFFSITE"]).default("WAREHOUSE"),
  isDefault: z.boolean().default(false),
  parentId: z.string().nullable().optional(),
  notes: z.string().max(1000).optional(),
  tags: z.array(z.string()).default([]),
  // D42/D78: how many stored items the place is meant to hold. Blank stays blank (never 0, never 0% full).
  capacity: blankableNumber(z.number().int("Capacity must be a whole number").min(1, "Capacity must be 1 or more")).optional(),
}).refine(
  (data) => (data.latitude != null) === (data.longitude != null),
  { message: "Both latitude and longitude must be provided together" }
);

export type LocationFormValues = z.input<typeof locationSchema>;

