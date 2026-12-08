import { z } from "zod";

import { DISCOUNT_MODES } from "@/lib/discount-mode";
import { blankableNumber } from "./blankable";

// Shared field pieces (R-3.1/R-8.6.1 single source of truth) — `lineItemSchema` and
// `customLineItemSchema` used to hand-duplicate these bounds character-for-character;
// a divergence between the two copies would be a defect even while they stayed in sync
// by accident (#747). `pricingType`/`description`/`notes` are NOT pulled in here — they
// genuinely diverge per-schema (custom items require a description and support a
// narrower pricingType enum, and the two schemas cap `notes` differently), so those stay
// declared inline on each schema rather than being forced into a shared piece.
const quantityField = z.coerce.number().int().min(1).max(99999).default(1);

// `blankableNumber` (blank money stays blank, never $0, #1249) lives in ./blankable.

const unitPriceField = blankableNumber(z.number().min(0).max(999999.99));
const durationField = z.coerce.number().int().min(1).max(3650).default(1);
const discountField = blankableNumber(z.number().min(0).max(999999.99));
// #1012 — the ENTRY shape of `discountField` ($ off vs % of the line gross).
// `discount` stays the resolved flat dollar amount; this rides alongside it so
// documents can print the discount the way it was typed. Optional/absent = "$".
export const discountModeField = z.enum(DISCOUNT_MODES).optional();
// T3 (#1091, docs/designs/tax-model.md §3/§6) — per-line tax rate override,
// same 0-100 bound as the project-level rate (src/lib/validations/project.ts)
// and moneyGuards.ts's server-side re-check. Blank = inherit, now on the same
// `blankableNumber` shape as `unitPrice`/`discount` above — this was the exact
// #1249 defect (blank landing as an explicit 0 override), deliberately split
// off into its own change since it affects what a client is taxed rather than
// what a line displays. See docs/designs/tax-model.md §3.5.
const taxRateField = blankableNumber(z.number().min(0).max(100));
const categoryIdField = z.string().optional();
const groupIdField = z.string().optional();
const isOptionalField = z.boolean().default(false);
// Internal lines: gear the client never sees or pays for. Mirrors the `internal` arg of the add mutations
// (convex/lineItemWrites.ts); the server decides whether the line may carry it.
const internalField = z.boolean().optional();

export const lineItemSchema = z.object({
  type: z
    .enum(["EQUIPMENT", "SERVICE", "LABOUR", "TRANSPORT", "MISC", "SALE"])
    .default("EQUIPMENT"),
  // WS11 (#950) — set only on `type: "SALE"` lines, never inferred. NEW_STOCK
  // = sell from new stock (no rental-asset impact, decrements
  // Model.saleStockQuantity). FROM_RENTAL_STOCK = sell an owned unit/bulk
  // qty out of rental stock (serialised -> AssetStatus "SOLD"; bulk ->
  // adjustBulkTotal). See FEATUREDOCS/67-sales-line-items.md.
  saleMode: z.enum(["NEW_STOCK", "FROM_RENTAL_STOCK"]).optional(),
  modelId: z.string().optional(),
  assetId: z.string().optional(),
  bulkAssetId: z.string().optional(),
  categoryId: categoryIdField,
  groupId: groupIdField,
  description: z.string().max(500).optional(),
  quantity: quantityField,
  unitPrice: unitPriceField,
  pricingType: z.enum(["PER_DAY", "PER_WEEK", "FLAT", "PER_HOUR", "OPTIMIZED"]).default("PER_DAY"),
  duration: durationField,
  discount: discountField,
  discountMode: discountModeField,
  taxRate: taxRateField,
  priceBreakdown: z.string().optional(),
  priceOverridden: z.boolean().default(false),
  overrideReason: z.string().max(200).optional(),
  groupName: z.string().optional(),
  notes: z.string().optional(),
  isOptional: isOptionalField,
  internal: internalField,
  // `isSubhire` removed (Wave 2). Sub-hire detection via `subHireId != null`.
  showSubhireOnDocs: z.boolean().default(false),
  supplierId: z.string().optional(),
  subhireOrderNumber: z.string().max(100).optional(),
  xeroAccountCode: z.string().max(50).optional(),
  xeroTaxType: z.string().max(50).optional(),
});

export type LineItemFormValues = z.input<typeof lineItemSchema>;

/** The phone RowEditorSheet's fields, derived from `lineItemSchema` (R-8.6.3):
 *  a blank price/discount parses to `undefined`, never `0` (CLAUDE.md "$0 is a
 *  PRICE"). */
export const rowEditorSchema = lineItemSchema.pick({
  quantity: true,
  unitPrice: true,
  discount: true,
  discountMode: true,
});

export const customLineItemSchema = z.object({
  description: z.string().min(1, "Name is required").max(200),
  quantity: quantityField,
  unitPrice: unitPriceField,
  pricingType: z.enum(["PER_DAY", "PER_WEEK", "FLAT", "PER_HOUR"]).default("FLAT"),
  duration: durationField,
  discount: discountField,
  discountMode: discountModeField,
  taxRate: taxRateField,
  categoryId: categoryIdField,
  groupId: groupIdField,
  notes: z.string().max(500).optional(),
  isOptional: isOptionalField,
  internal: internalField,
});

export type CustomLineItemFormValues = z.input<typeof customLineItemSchema>;
