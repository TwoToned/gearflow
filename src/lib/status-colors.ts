/**
 * Centralized status color system.
 *
 * Every status enum in the app maps to a semantic color intent here.
 * Components use `getStatusColor(category, value)` to look up styles,
 * eliminating scattered inline color maps across 20+ files.
 *
 * Color intents map to CSS custom properties from DESIGN.md:
 *   success → --ok / --ok-soft
 *   warning → --warn / --warn-soft
 *   error   → --t-out / --out-soft  (tinted red — problem state)
 *   info    → --info / --blue-soft
 *   neutral → --rep / --rep-soft
 *   primary → --action-red (solid fill — live/active/in-use state)
 *
 * Red disambiguation (DESIGN.md §1) — RVLT token names:
 *   primary pill = bg-primary text-white                (solid red = LIVE/ACTIVE)
 *   error pill   = bg-out-soft text-t-out            (tinted red = PROBLEM)
 *   --red = #E0363D (primary accent)
 *   --t-out = #F26F73 (overdue/timed-out semantic, lighter red)
 *   --out-soft = rgba(224,54,61,.18) (subtle red tint for error bg)
 */

import type { GearStageKey } from "@/lib/vocabulary";

export type ColorIntent = "success" | "warning" | "error" | "info" | "neutral" | "primary";

/** CSS classes for each color intent — dot + text pattern */
export const intentStyles: Record<ColorIntent, {
  dot: string;
  text: string;
  pill: string;
  bg: string;
  /** Ring colour for stepper nodes (e.g. the warehouse lifecycle). */
  ring: string;
}> = {
  // RVLT token names: --ok (green), --warn (amber), --red/--t-out (red),
  // --blue (info), --rep (neutral/muted), --red (primary/live)
  success: {
    dot: "bg-ok",
    text: "text-ok",
    pill: "bg-ok-soft text-ok",
    bg: "bg-ok-soft",
    ring: "ring-ok",
  },
  warning: {
    dot: "bg-warn",
    text: "text-warn",
    pill: "bg-warn-soft text-warn",
    bg: "bg-warn-soft",
    ring: "ring-warn",
  },
  error: {
    dot: "bg-t-out",
    text: "text-t-out",
    pill: "bg-out-soft text-t-out",
    bg: "bg-out-soft",
    ring: "ring-t-out",
  },
  info: {
    dot: "bg-blue",
    text: "text-info",
    pill: "bg-blue-soft text-info",
    bg: "bg-blue-soft",
    ring: "ring-blue",
  },
  neutral: {
    dot: "bg-rep",
    text: "text-rep",
    pill: "bg-rep-soft text-rep",
    bg: "bg-rep-soft",
    ring: "ring-rep",
  },
  primary: {
    dot: "bg-red",
    text: "text-red-text",
    pill: "bg-primary text-white",
    bg: "bg-red-soft",
    ring: "ring-red",
  },
};

// ─── Status → Intent Mappings ───────────────────────────────────

const assetStatusIntent: Record<string, ColorIntent> = {
  AVAILABLE: "success",
  CHECKED_OUT: "primary",
  IN_MAINTENANCE: "warning",
  RESERVED: "info",
  RETIRED: "neutral",
  LOST: "error",
  // WS11 (#950) — terminal like RETIRED, neutral (not an error/problem state).
  SOLD: "neutral",
};

const bulkAssetStatusIntent: Record<string, ColorIntent> = {
  ACTIVE: "success",
  LOW_STOCK: "warning",
  OUT_OF_STOCK: "error",
  RETIRED: "neutral",
};

const kitStatusIntent: Record<string, ColorIntent> = {
  AVAILABLE: "success",
  CHECKED_OUT: "primary",
  IN_MAINTENANCE: "warning",
  RETIRED: "neutral",
  INCOMPLETE: "error",
  RESERVED: "warning",
  UNKNOWN: "neutral",
};

/**
 * Gear stage → intent (UX unification D2, spec §4) — the ONE table every stage
 * renderer reads (warehouse floor cards, lifecycle stepper, stage chips).
 * Words live in `vocabulary.ts`.
 */
const gearStageIntent: Record<GearStageKey, ColorIntent> = {
  to_prep: "neutral", // nothing has happened yet
  prepped: "info", // packed and waiting
  deployed: "primary", // Out: solid red is reserved for CHECKED_OUT / live
  returned: "warning", // work remains
  deprepped: "success", // done
  closed: "neutral", // archived (rendered outline by the caller)
};

const projectStatusIntent: Record<string, ColorIntent> = {
  ENQUIRY: "neutral",
  QUOTING: "info",
  QUOTED: "info",
  // Waiting on someone else to act (the client's money), like PREPPING waits on
  // the warehouse — warning, not success: nothing is settled yet.
  AWAITING_PAYMENT: "warning",
  CONFIRMED: "success",
  PREPPING: "warning",
  CHECKED_OUT: "primary",
  ON_SITE: "primary",
  // Solid red is reserved for the live states (DESIGN.md): a job that is back is the gear's
  // Returned stage, amber, work remains (de-prep, checks). It was red, which read as an error.
  RETURNED: gearStageIntent.returned,
  COMPLETED: "success",
  INVOICED: "success",
  CANCELLED: "error",
};

/**
 * The floor's job stages (spec §9c.2) borrow the gear-stage intent of the gear
 * stage they wait on, so the two can never drift (R-3.1).
 */
export const floorStageIntent = {
  topick: gearStageIntent.to_prep,
  prepping: gearStageIntent.prepped,
  ready: gearStageIntent.prepped,
  out: gearStageIntent.deployed,
  returning: gearStageIntent.returned,
} as const satisfies Record<string, ColorIntent>;

const lineItemStatusIntent: Record<string, ColorIntent> = {
  QUOTED: "info",
  CONFIRMED: "success",
  // Stage colours are defined once, in gearStageIntent (D2 / R-3.1).
  PREPPED: gearStageIntent.prepped,
  CHECKED_OUT: gearStageIntent.deployed,
  RETURNED: gearStageIntent.returned,
  CANCELLED: "error",
};

const maintenanceStatusIntent: Record<string, ColorIntent> = {
  SCHEDULED: "info",
  AWAITING_PARTS: "warning",
  IN_PROGRESS: "primary", // §1: active work = live red
  QA: "warning",
  COMPLETED: "success",
  CANCELLED: "error",
};

// Maintenance work-order result (MaintenanceResult enum). §1: a FAIL is a
// problem (t-out/error), a CONDITIONAL is a caution (warning), a PASS is good.
const maintenanceResultIntent: Record<string, ColorIntent> = {
  PASS: "success",
  FAIL: "error",
  CONDITIONAL: "warning",
};

const supplierOrderStatusIntent: Record<string, ColorIntent> = {
  DRAFT: "neutral",
  ORDERED: "info",
  PARTIAL: "warning",
  RECEIVED: "success",
  CANCELLED: "error",
};

const subHireStatusIntent: Record<string, ColorIntent> = {
  DRAFT: "neutral",
  CONFIRMED: "warning",
  ON_HIRE: "info",
  RETURNED: "success",
  CANCELLED: "neutral",
};

const conditionIntent: Record<string, ColorIntent> = {
  NEW: "success",
  GOOD: "info",
  FAIR: "warning",
  POOR: "error",
  DAMAGED: "error",
};

const crewMemberStatusIntent: Record<string, ColorIntent> = {
  ACTIVE: "success",
  INACTIVE: "neutral",
  ON_LEAVE: "warning",
  ARCHIVED: "neutral",
};

const assignmentStatusIntent: Record<string, ColorIntent> = {
  PENDING: "neutral",
  OFFERED: "info",
  ACCEPTED: "primary",
  DECLINED: "error",
  CONFIRMED: "success",
  CANCELLED: "error",
  COMPLETED: "success",
};

// Crew availability windows (CrewAvailabilityType enum). Used by the crew planner
// board cells. UNAVAILABLE = a hard block (problem/error tint), TENTATIVE = soft
// (warning), PREFERRED = good-to-book (success).
const availabilityTypeIntent: Record<string, ColorIntent> = {
  UNAVAILABLE: "error",
  TENTATIVE: "warning",
  PREFERRED: "success",
};

// Test & Tag compliance status (computed per-asset). §1: OVERDUE/FAILED are a
// problem (t-out/error), DUE_SOON is a caution (warning), a CURRENT/valid test
// is success (ok). NOT_YET_TESTED + RETIRED are neutral.
const testTagStatusIntent: Record<string, ColorIntent> = {
  CURRENT: "success",
  DUE_SOON: "warning",
  OVERDUE: "error",
  FAILED: "error",
  NOT_YET_TESTED: "neutral",
  RETIRED: "neutral",
};

// Test & Tag test result (TestResult enum). §1: a FAIL is a problem (t-out/error),
// a PASS is good (ok), NOT_APPLICABLE is neutral.
const testTagResultIntent: Record<string, ColorIntent> = {
  PASS: "success",
  FAIL: "error",
  NOT_APPLICABLE: "neutral",
};

const serviceStatusIntent: Record<string, ColorIntent> = {
  PLANNED: "neutral",
  CONFIRMED: "info",
  IN_PROGRESS: "primary",
  COMPLETED: "success",
  CANCELLED: "error",
};

const shiftStatusIntent: Record<string, ColorIntent> = {
  SCHEDULED: "info",
  IN_PROGRESS: "warning",
  COMPLETED: "success",
  CANCELLED: "error",
  NO_SHOW: "error",
};

const timeEntryStatusIntent: Record<string, ColorIntent> = {
  DRAFT: "neutral",
  SUBMITTED: "info",
  APPROVED: "success",
  DISPUTED: "warning",
  EXPORTED: "success",
};

const clientTypeIntent: Record<string, ColorIntent> = {
  COMPANY: "info",
  INDIVIDUAL: "primary",
  VENUE: "warning",
  PRODUCTION_COMPANY: "success",
};

const locationTypeIntent: Record<string, ColorIntent> = {
  WAREHOUSE: "info",
  VENUE: "warning",
  VEHICLE: "primary",
  OFFSITE: "neutral",
};

const memberRoleIntent: Record<string, ColorIntent> = {
  owner: "warning",
  admin: "info",
  manager: "primary",
  member: "success",
  staff: "success",
  warehouse: "warning",
  viewer: "neutral",
};

const activityActionIntent: Record<string, ColorIntent> = {
  CREATE: "success",
  UPDATE: "info",
  DELETE: "error",
  STATUS_CHANGE: "primary",
  CHECK_OUT: "warning",
  CHECK_IN: "warning",
  SCAN: "neutral",
  ASSIGN: "primary",
  UNASSIGN: "primary",
  EXPORT: "info",
  IMPORT: "info",
  INVITE: "info",
};

const notificationSeverityIntent: Record<string, ColorIntent> = {
  error: "error",
  warning: "warning",
  info: "info",
};

// Crew conflict/availability severity (WS8 #947) — the picker badge, the
// crew-table conflict column, and the assignment edit dialog's conflict
// banners all key off this ONE map instead of each hand-picking a color.
// "hard" = a real hold on the crew member's time (UNAVAILABLE block, or a
// CONFIRMED/ACCEPTED/COMPLETED overlapping assignment — "Booked"). "soft" = a
// speculative hold (TENTATIVE block, or a PENDING/OFFERED overlapping
// assignment — "Pencilled"). "preferred" = a positive hint (the crew member
// WANTS this work), never a conflict.
const conflictSeverityIntent: Record<string, ColorIntent> = {
  hard: "error",
  soft: "warning",
  preferred: "success",
};

// Quote revision state (#989 — finance-workflow-ux.md §3.5). SENT is `info`
// (blue) and ACCEPTED is `primary` (solid red) — an earlier draft inverted
// these (SENT/ACCEPTED both mapped to a green "ok" pill in the Phase A rail's
// ad-hoc map), which contradicted DESIGN.md's own worked example: solid red is
// LIVE/ACTIVE and explicitly names ACCEPTED as a member. SUPERSEDED has no
// entry — a dead revision doesn't earn a filled pill (rendered as plain
// `text-muted` text by the caller, not looked up here).
const quoteStatusIntentMap: Record<string, ColorIntent> = {
  DRAFT: "neutral",
  SENT: "info",
  ACCEPTED: "primary",
  DECLINED: "error",
  EXPIRED: "warning",
  RECALLED: "warning",
};

// ─── Category Registry ──────────────────────────────────────────

export type StatusCategory =
  | "asset"
  | "bulkAsset"
  | "kit"
  | "project"
  | "lineItem"
  | "maintenance"
  | "maintenanceResult"
  | "supplierOrder"
  | "condition"
  | "crewMember"
  | "assignment"
  | "availabilityType"
  | "service"
  | "shift"
  | "timeEntry"
  | "clientType"
  | "locationType"
  | "memberRole"
  | "activity"
  | "notification"
  | "subHire"
  | "testTag"
  | "testTagResult"
  | "conflictSeverity"
  | "quote"
  | "gearStage";

const categoryMap: Record<StatusCategory, Record<string, ColorIntent>> = {
  asset: assetStatusIntent,
  bulkAsset: bulkAssetStatusIntent,
  kit: kitStatusIntent,
  project: projectStatusIntent,
  lineItem: lineItemStatusIntent,
  maintenance: maintenanceStatusIntent,
  maintenanceResult: maintenanceResultIntent,
  supplierOrder: supplierOrderStatusIntent,
  condition: conditionIntent,
  crewMember: crewMemberStatusIntent,
  assignment: assignmentStatusIntent,
  availabilityType: availabilityTypeIntent,
  service: serviceStatusIntent,
  shift: shiftStatusIntent,
  timeEntry: timeEntryStatusIntent,
  clientType: clientTypeIntent,
  locationType: locationTypeIntent,
  memberRole: memberRoleIntent,
  activity: activityActionIntent,
  notification: notificationSeverityIntent,
  subHire: subHireStatusIntent,
  testTag: testTagStatusIntent,
  testTagResult: testTagResultIntent,
  conflictSeverity: conflictSeverityIntent,
  quote: quoteStatusIntentMap,
  gearStage: gearStageIntent,
};

/**
 * Get the color intent for a status value.
 *
 * @example
 * getStatusIntent("asset", "AVAILABLE")  // → "success"
 * getStatusIntent("project", "CANCELLED") // → "error"
 */
export function getStatusIntent(category: StatusCategory, value: string): ColorIntent {
  return categoryMap[category]?.[value] ?? "neutral";
}

/**
 * Get the full style object for a status value.
 *
 * @example
 * const styles = getStatusColor("asset", "AVAILABLE");
 * // styles.dot → "bg-success"
 * // styles.text → "text-success"
 * // styles.pill → "bg-success-subtle text-success"
 */
export function getStatusColor(category: StatusCategory, value: string) {
  const intent = getStatusIntent(category, value);
  return intentStyles[intent];
}

/**
 * Left-accent border class for an intent's colored card/callout treatment
 * (e.g. `border-l-[3px] border-l-t-out`) — derived from the same token as
 * `dot` instead of a caller hand-picking a color name. Reuses the
 * `border-l-<token>` convention already used verbatim across the app
 * (csv-import-dialog, equipment-add-form, crew-panel, etc.) so a caller
 * migrating a hardcoded `border-l-t-out`/`border-l-warn` string keeps the
 * exact same visual result while going through the shared intent system.
 *
 * @example
 * intentBorderClass("error")   // → "border-l-t-out"
 * intentBorderClass("warning") // → "border-l-warn"
 */
export function intentBorderClass(intent: ColorIntent): string {
  return intentStyles[intent].dot.replace(/^bg-/, "border-l-");
}

/**
 * Quote revision state → intent (#989), alongside `assetStatusIntent`. Callers
 * render `SUPERSEDED` as plain `text-muted` text rather than calling this —
 * a dead revision doesn't earn a filled pill (finance-workflow-ux.md §3.5).
 *
 * @example
 * quoteStatusIntent("SENT")     // → "info"
 * quoteStatusIntent("ACCEPTED") // → "primary"
 */
export function quoteStatusIntent(status: string): ColorIntent {
  return getStatusIntent("quote", status);
}

/** The `status` values `<Badge>` accepts — the presentational vocabulary. */
export type BadgeStatus = "ok" | "warn" | "overbooked" | "info" | "primary" | "neutral";

/**
 * Bridge a `ColorIntent` to `<Badge>`'s own status vocabulary.
 *
 * `ColorIntent` is the semantic layer (what a status MEANS); `BadgeStatus` is
 * the presentational one (which pill to draw). This function is the single
 * crossing between them — it used to exist as two byte-identical private
 * copies in `project-quote-rail.tsx` and `finance/page.tsx`, whose own comments
 * acknowledged the duplication. Adding a third for the Overview quote card is
 * what finally made it worth extracting (R-3.1).
 *
 * @example
 * intentToBadgeStatus("error") // → "overbooked"
 */
export function intentToBadgeStatus(intent: ColorIntent): BadgeStatus {
  switch (intent) {
    case "success":
      return "ok";
    case "warning":
      return "warn";
    case "error":
      return "overbooked";
    case "info":
      return "info";
    case "primary":
      return "primary";
    default:
      return "neutral";
  }
}
