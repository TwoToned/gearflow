import { ConvexError } from "convex/values";
// Import from the concrete module, NOT the "@/lib/errors" barrel: the barrel also
// re-exports `withAction` (a server-action wrapper) + the Prisma translator, and this
// module is imported by client hooks (use-line-item-writes / use-native-project-writes).
// Pulling the barrel into a small client chunk drags that server code in and trips
// Turbopack's scope-hoist merge (`EcmascriptModuleContent::new_merged failed`).
import { UserFacingError } from "@/lib/errors/user-facing-error";

/**
 * Phase 6b — route post-write email side-effects through the Convex durable,
 * idempotent scheduler (`api.emails.enqueue` → `internal.emailActions.deliver`)
 * instead of an inline `sendEmail()` on the request path. Server-side runtime env
 * (Coolify, no rebuild), default OFF. Flip only after the Convex deployment has
 * `RESEND_API_KEY` + `EMAIL_FROM` set and a preview dogfood confirms delivery.
 *
 * REMOVE-BY 2026-10-18 (POLICY.md R-4.5 — dated removal condition): this is the last
 * remaining NATIVE_* legacy fork. Once `NATIVE_EMAIL_SIDEEFFECTS=true` has run in prod
 * through a full cycle with confirmed delivery, delete the legacy inline-`sendEmail`
 * branch in `email-side-effect.ts`, make the Convex-scheduler path unconditional, and
 * drop this flag. Blocked only on setting `RESEND_API_KEY`/`EMAIL_FROM` on prod Convex.
 */
export const nativeEmailSideEffects = (): boolean =>
  process.env.NATIVE_EMAIL_SIDEEFFECTS === "true";

/**
 * Map an assetWrites mutation's `ConvexError({ code })` back to the rich
 * UserFacingError (title + hint) the server-action path threw, so the toast UX is
 * identical whether the write ran natively or on the legacy path. Non-matching
 * errors pass through unchanged.
 */
const ASSET_WRITE_ERROR_MAP: Record<
  string,
  { title: string; message: string; hint?: string }
> = {
  // An unexpected server failure (convex/lib/functions.ts): its own message names the ref
  // the user can quote; the real cause has already gone to PostHog (convex_server_error).
  INTERNAL_ERROR: {
    title: "Something went wrong",
    message: "Something went wrong on our side. Please try again, and contact support if it keeps happening.",
  },
  // The ONE delete gate (convex/lib/assetHistory.ts): a job, a kit, accessories, maintenance, a test,
  // a check or a scan each block it, and the mutation's own message names which.
  ASSET_HAS_HISTORY: {
    title: "Cannot delete",
    message: "This asset has history, so deleting it would destroy that record.",
    hint: "Retire it instead so the history stays intact.",
  },
  // Retire / Reinstate are the only paths into and out of retired, archived (assets, bulk stock, models).
  USE_RETIRE: {
    title: "Use Retire or Reinstate",
    message: "An edit can't move an asset into or out of retired.",
    hint: "Use Retire or Reinstate from the asset's menu.",
  },
  USE_ARCHIVE: {
    title: "Use Archive or Restore",
    message: "An edit can't change whether a model is archived.",
    hint: "Use Archive or Restore from the model's menu.",
  },
  ASSET_IN_KIT: {
    // Shared code across the asset-DELETE path (convex/assetWrites.ts) and the line-item
    // ADD path (convex/lineItemWrites.ts addNative). These are the DELETE-context static
    // fallbacks; the add path passes its own dynamic title/message/hint (all three are
    // preferred over these statics — see mapAssetWriteError), so neither context regresses.
    title: "Cannot delete",
    message: "This asset is part of a kit.",
    hint: "Remove it from the kit first, then delete.",
  },
  ASSET_HAS_ACCESSORIES: {
    title: "Cannot delete",
    message: "This asset has accessories attached.",
    hint: "Detach its accessories first, then delete.",
  },
  DUPLICATE_ASSET_TAG: {
    title: "Duplicate asset tag",
    message: "That asset tag already exists.",
    hint: "Use a different asset tag.",
  },
  // Line-item removeNative guards (mirror src/server/line-items.ts).
  NOT_FOUND: {
    title: "Line item not found",
    message: "This item was deleted by someone else. Refresh the page.",
  },
  KIT_CHILD: {
    title: "Cannot remove this item",
    message: "This item is part of a Kit.",
    hint: "Remove the Kit from the job instead — that will remove all its members at once.",
  },
  ACCESSORY_CHILD: {
    title: "Cannot remove this item",
    message: "This item is an accessory of another asset.",
    hint: "Remove the parent asset's line to remove it, or detach the accessory from the asset in the catalog.",
  },
  // Line-item availability guards (mirror src/server/line-items.ts). All carry a
  // dynamic message (and ASSET_UNAVAILABLE / INSUFFICIENT_STOCK a dynamic hint) from
  // the mutation; these are the static fallbacks / titles.
  INSUFFICIENT_STOCK: {
    title: "Not enough available",
    message: "Not enough stock is free during those dates.",
    hint: "Reduce the quantity, change the dates, or add a sub-hire to cover the gap.",
  },
  ASSET_DOUBLE_BOOKED: {
    title: "Asset already booked",
    message: "This asset is already booked during those dates.",
    hint: "Pick a different asset, adjust the rental dates, or remove it from the other job.",
  },
  ASSET_UNAVAILABLE: {
    title: "Asset cannot be added",
    message: "This asset is unavailable.",
    hint: "Pick a different asset.",
  },
  KIT_UNAVAILABLE: {
    title: "Kit cannot be added",
    message: "This kit is unavailable.",
    hint: "Pick a different kit.",
  },
  KIT_DOUBLE_BOOKED: {
    title: "Kit already booked",
    message: "This kit is already booked during those dates.",
    hint: "Pick a different kit, adjust the rental dates, or remove it from the other job.",
  },
  // #1230 pricing-lock gate (convex/lib/projectLocks.ts) — the ONE code that
  // replaces the deleted FINANCIALS_LOCKED/PROJECT_LOCKED/JUSTIFICATION_REQUIRED
  // trio (the whole 4-tier lock system collapsed to one boolean).
  PRICING_LOCKED: {
    title: "Pricing is locked",
    message: "This job's pricing is locked. Clear the lock (job header) to edit money fields.",
    hint: "An admin/owner/manager or this job's assigned PM can clear it — it's logged and auditable.",
  },
  // Internal lines (convex/lineItemInternalWrites.ts): the server's own message names the fix, so it is shown as sent.
  INTERNAL_OPTIONAL_CONFLICT: {
    title: "Can't be Internal",
    message: "An Optional or Charge-as-extra line is offered to the client, so it cannot be Internal.",
  },
  INTERNAL_TYPE_NOT_ALLOWED: {
    title: "Can't be Internal",
    message: "Only gear and custom items can be Internal.",
  },
  INTERNAL_SECTION_MIXED: {
    title: "Can't make this Internal",
    message: "This section holds items that must stay visible to the client.",
  },
  INTERNAL_INHERITED: {
    title: "Follows its parent",
    message: "This item follows its parent or section. Change the parent instead.",
  },
  // UX Phase 8: Make-live's Undo is checked against the live pointer it expects.
  VERSION_CHANGED: {
    title: "Can't undo",
    message: "That version has changed since it was saved, so it was kept.",
  },
  VERSION_IS_LIVE: {
    title: "Can't delete a live version",
    message: "That version is live. Make another version live first.",
  },
  VERSION_LIVE_MOVED: {
    title: "Can't undo",
    message: "The live version changed since that action, so it can't be undone automatically.",
  },
  FORBIDDEN_UNLOCK_PRICING: {
    title: "Not allowed",
    message: "Only org admins/owners/managers or this job's assigned PM(s) can clear the pricing lock.",
  },
};

export function mapAssetWriteError(e: unknown): unknown {
  if (
    e instanceof ConvexError &&
    e.data &&
    typeof e.data === "object" &&
    "code" in e.data &&
    typeof (e.data as { code: unknown }).code === "string"
  ) {
    const code = (e.data as { code: string }).code;
    const mapped = ASSET_WRITE_ERROR_MAP[code];
    if (mapped) {
      // Prefer the mutation's own message (some carry dynamic detail, e.g. the
      // offending asset tag) over the static fallback.
      const dyn = (e.data as { message?: unknown }).message;
      const message = typeof dyn === "string" && dyn ? dyn : mapped.message;
      // Prefer the mutation's own hint + title too (e.g. LOST vs RETIRED guidance, the
      // stock-breakdown detail, or the add-vs-delete context of a shared code like
      // ASSET_IN_KIT) over the static fallback — mirrors the message rule.
      const dynHint = (e.data as { hint?: unknown }).hint;
      const hint = typeof dynHint === "string" && dynHint ? dynHint : mapped.hint;
      const dynTitle = (e.data as { title?: unknown }).title;
      const title = typeof dynTitle === "string" && dynTitle ? dynTitle : mapped.title;
      return new UserFacingError({ code, title, message, hint });
    }
  }
  return e;
}

/**
 * Domain-agnostic alias — the DUPLICATE_ASSET_TAG mapping is shared by the kit
 * write path (kits reject duplicate tags with the same code).
 */
export const mapNativeWriteError = mapAssetWriteError;
