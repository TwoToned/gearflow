import { z } from "zod";
import { MAX_TAG_LEN, MAX_TAGS } from "../../../convex/lib/tagLimits";
import { DEFAULT_JOB_TYPE, JOB_TYPE_KEY_MAX } from "../../../convex/lib/jobTypes";

export const projectSchema = z.object({
  projectNumber: z.string().max(50).optional().default(""),
  name: z.string().min(1, "Name is required").max(200),
  clientId: z.string().optional(),
  // Per-project contact picker (WS9 #948) — defaults to the client's primary
  // contact when unset; cleared server-side when clientId changes (projectWrites.ts).
  clientContactId: z.string().optional(),
  status: z
    .enum([
      "ENQUIRY",
      "QUOTING",
      "QUOTED",
      "AWAITING_PAYMENT",
      "CONFIRMED",
      "PREPPING",
      "CHECKED_OUT",
      "ON_SITE",
      "RETURNED",
      "COMPLETED",
      "INVOICED",
      "CANCELLED",
    ])
    .default("ENQUIRY"),
  // A job type KEY from the org's list (Settings → Job types). The list is per org, so the server checks the
  // value (`assertJobTypeAssignable`); here only its shape.
  type: z.string().min(1).max(JOB_TYPE_KEY_MAX).default(DEFAULT_JOB_TYPE),
  description: z.string().max(2000).optional(),
  locationId: z.string().optional(),
  siteContactName: z.string().max(200).optional(),
  siteContactPhone: z.string().max(50).optional(),
  siteContactEmail: z
    .string()
    .email("Invalid email")
    .max(200)
    .optional()
    .or(z.literal("")),
  accessNote: z.string().max(500).optional(),
  loadInDate: z.union([z.literal(""), z.coerce.date()]).optional().transform((v) => (v === "" ? undefined : v)),
  loadInTime: z.union([z.literal(""), z.string()]).optional().transform((v) => (v === "" ? undefined : v)),
  eventStartDate: z.union([z.literal(""), z.coerce.date()]).optional().transform((v) => (v === "" ? undefined : v)),
  eventStartTime: z.union([z.literal(""), z.string()]).optional().transform((v) => (v === "" ? undefined : v)),
  eventEndDate: z.union([z.literal(""), z.coerce.date()]).optional().transform((v) => (v === "" ? undefined : v)),
  eventEndTime: z.union([z.literal(""), z.string()]).optional().transform((v) => (v === "" ? undefined : v)),
  loadOutDate: z.union([z.literal(""), z.coerce.date()]).optional().transform((v) => (v === "" ? undefined : v)),
  loadOutTime: z.union([z.literal(""), z.string()]).optional().transform((v) => (v === "" ? undefined : v)),
  // WS2 (#941) — the two-window date model. projectStartDate/projectEndDate are
  // the gear-committed window (blank by default — falls back to the rental window
  // at read time via getProjectWindow, R-3.1). loadInDate/loadOutDate/event* stay
  // for one rollout cycle as deprecated aliases — see FEATUREDOCS/10.
  projectStartDate: z.union([z.literal(""), z.coerce.date()]).optional().transform((v) => (v === "" ? undefined : v)),
  projectStartTime: z.union([z.literal(""), z.string()]).optional().transform((v) => (v === "" ? undefined : v)),
  projectEndDate: z.union([z.literal(""), z.coerce.date()]).optional().transform((v) => (v === "" ? undefined : v)),
  projectEndTime: z.union([z.literal(""), z.string()]).optional().transform((v) => (v === "" ? undefined : v)),
  rentalStartDate: z.union([z.literal(""), z.coerce.date()]).optional().transform((v) => (v === "" ? undefined : v)),
  rentalEndDate: z.union([z.literal(""), z.coerce.date()]).optional().transform((v) => (v === "" ? undefined : v)),
  // Manual override + "edited" marker for the derived billing-weeks/days summary
  // (#943) — absent = derived from rentalStartDate/rentalEndDate via
  // src/lib/billing-derivation.ts `deriveBillingSummary`. Replaces the retired
  // defaultRentalPeriod/defaultRentalQuantity fields.
  billingWeeksOverride: z.coerce.number().int().min(0).max(522).optional(),
  billingDaysOverride: z.coerce.number().int().min(0).max(6).optional(),
  taxRate: z.coerce.number().min(0).max(100).optional(),
  crewNotes: z.string().max(5000).optional(),
  internalNotes: z.string().max(5000).optional(),
  clientNotes: z.string().max(5000).optional(),
  discountPercent: z.coerce.number().min(0).max(100).optional(),
  // WS1 (#940) — depositPercent moved to the CLIENT payment profile
  // (src/lib/validations/client.ts); depositPaid/invoicedTotal are now
  // recalc-derived from the project's invoices, never hand-typed. All three
  // removed from this form schema — see FEATUREDOCS/66-finance-quotes-invoices.md.
  tags: z.array(z.string().trim().min(1).max(MAX_TAG_LEN)).max(MAX_TAGS).default([]),
});

export type ProjectFormValues = z.input<typeof projectSchema>;

// ─── Logistics: dates + site contact patch ──────────────────────────────────

const dayString = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date")]);
const clockString = z.union([z.literal(""), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a valid time")]);

/**
 * The Logistics tab's partial project write (dates sheet + site contact sheet).
 * `undefined` leaves a field alone; `""` clears it. Bounds mirror `projectSchema`
 * (R-8.6.3); the Convex `updateNative` re-checks the string lengths server-side.
 */
export const projectSchedulePatchSchema = z.object({
  rentalStartDate: dayString.optional(),
  rentalEndDate: dayString.optional(),
  projectStartDate: dayString.optional(),
  projectStartTime: clockString.optional(),
  projectEndDate: dayString.optional(),
  projectEndTime: clockString.optional(),
  siteContactName: z.string().max(200).optional(),
  siteContactPhone: z.string().max(50).optional(),
  siteContactEmail: z.string().max(200).optional(),
  accessNote: z.string().max(500).optional(),
});
export type ProjectSchedulePatch = z.input<typeof projectSchedulePatchSchema>;
