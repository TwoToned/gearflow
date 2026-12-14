/**
 * Availability / double-booking CORE for the native line-item mutations
 * (`convex/lineItemWrites.ts` addNative / patchNative).
 *
 * The two pure stock-math helpers (`resolveModelAssetType`, `computeStockBreakdown`)
 * are copied BYTE-FOR-BYTE from `src/lib/overbooking-core.ts:57-87` — the Convex
 * bundler can't resolve the `@/` alias, so they're duplicated here (same pattern as
 * `convex/lib/reservationConflicts.ts`) and PINNED against the originals by a
 * cross-import equality test in `convex/availabilityCore.test.ts`.
 *
 * `loadModelAvailabilityBundle` mirrors `convex/availabilityCheck.ts:21-53` (minus the
 * bulk-accessory count) — all reads are backend-local + bounded (referenced-only
 * projects). `computeModelAvailability` is PURE and mirrors the model-path math in
 * `src/server/line-items.ts:192-252` (== `checkAvailability`), so the enforcement the
 * native mutation adds is parity-equivalent to the server-side pre-check.
 *
 * `findAssetConflict` mirrors the dated asset double-booking check in
 * `src/server/line-items.ts:107-158`, bounded to the asset's referenced projects.
 */
import type { QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { getProjectWindow } from "./projectWindow";
import { stockBackedQty } from "./stockBackedQty";
import { loadBorrowedMembers } from "./kitBorrow";
import { unlimitedBudget } from "./readBudget";

// ─── Pure stock breakdown (copied byte-for-byte from overbooking-core.ts) ─────

export function resolveModelAssetType(
  assetType: string | null | undefined,
  hasBulkAssets: boolean,
  hasAssets: boolean,
): "SERIALIZED" | "BULK" {
  if (assetType === "BULK") return "BULK";
  if (assetType === "SERIALIZED") return hasBulkAssets && !hasAssets ? "BULK" : "SERIALIZED";
  return hasBulkAssets ? "BULK" : "SERIALIZED";
}

export function computeStockBreakdown(model: {
  assetType: "SERIALIZED" | "BULK";
  assets: { status: string }[];
  bulkAssets: { totalQuantity: number }[];
}): { totalStock: number; effectiveStock: number; unavailable: number } {
  if (model.assetType === "SERIALIZED") {
    const totalStock = model.assets.length;
    const unavailable = model.assets.filter(
      (a) =>
        a.status === "IN_MAINTENANCE" ||
        a.status === "LOST" ||
        a.status === "RETIRED" ||
        // WS11 (#950) — a sold unit is terminal/disposed, same as RETIRED/LOST.
        a.status === "SOLD",
    ).length;
    return { totalStock, effectiveStock: totalStock - unavailable, unavailable };
  }
  const totalStock = model.bulkAssets.reduce(
    (sum, ba) => sum + ba.totalQuantity,
    0,
  );
  return { totalStock, effectiveStock: totalStock, unavailable: 0 };
}

/** Project statuses whose bookings are released (mirrors server literal list). */
export const DEAD_PROJECT_STATUSES: readonly string[] = ["CANCELLED", "RETURNED", "COMPLETED", "INVOICED"];

// ─── Two-layer hard/pencilled availability (WS3 #942) ─────────────────────────
// Byte-for-byte duplicate of `src/lib/overbooking-core.ts`'s
// PENCILLED_PROJECT_STATUSES/HARD_PROJECT_STATUSES/isConfirmedOrLater — the
// Convex bundler can't resolve the `@/` alias, so this is pinned against the
// original by a cross-import equality test in `availabilityCore.test.ts` (same
// pattern as the stock-math pin above).

/**
 * Statuses where the GIG ITSELF is still speculative — every one of its lines,
 * optional or not, stays PENCILLED (spec decision, WS3 #942/"Overbookings & Gaps").
 * Mirrors `stageIndexForStatus` stages before "confirmed"
 * (`src/components/projects/project-lifecycle.tsx`) without importing the
 * component. Never overlaps `DEAD_PROJECT_STATUSES` — a project in one of those
 * is already excluded from the booking window entirely upstream, so this set
 * only needs to partition the "still alive" statuses into pencilled vs hard.
 */
export const PENCILLED_PROJECT_STATUSES: ReadonlySet<string> = new Set([
  "ENQUIRY",
  "QUOTING",
  "QUOTED",
]);

/**
 * Statuses where the gig is locked in — every non-`isOptional` line HARD-holds
 * stock; an `isOptional` line stays pencilled regardless (the "confirmed gigs
 * hard-hold everything except optional lines" rule).
 */
export const HARD_PROJECT_STATUSES: ReadonlySet<string> = new Set([
  // #1236 — an agreed-but-unpaid job HARD-holds its gear. The client has said
  // yes and/or an invoice is out; letting someone else book the same stock while
  // a bank transfer clears is how you end up double-booked on the one job you
  // were most sure of. CANCELLED still releases it, as it always did.
  "AWAITING_PAYMENT",
  "CONFIRMED",
  "PREPPING",
  "CHECKED_OUT",
  "ON_SITE",
]);

/**
 * True once a project's status has passed QUOTED into CONFIRMED-or-later — the
 * "gig is locked in" boundary the two-layer pencil rule keys off. For any status
 * this doesn't explicitly recognise as hard, the safe default is `false`
 * (pencilled) — never silently promote an unrecognised status to hard.
 */
export function isConfirmedOrLater(status: string | null | undefined): boolean {
  return status != null && HARD_PROJECT_STATUSES.has(status);
}

// ─── Model availability bundle (mirror of availabilityCheck.checkBundle) ──────

export interface ModelAvailabilityBundle {
  model: Doc<"models"> | null;
  activeAssets: Doc<"assets">[];
  activeBulkAssets: Doc<"bulkAssets">[];
  lines: Doc<"projectLineItems">[];
  projects: Doc<"projects">[];
}

/**
 * ONE bundle of everything the model-level availability math needs, all reads
 * backend-local + bounded. Mirrors `convex/availabilityCheck.ts:21-53` exactly
 * (minus the bulk-accessory count, which enforcement doesn't use):
 * model (org-rechecked → null if another org), active assets/bulkAssets
 * (`isActive !== false`), this model's org line items, and the REFERENCED-ONLY
 * projects those lines point at (unique projectIds, each `by_cuid`, org-rechecked).
 */
export async function loadModelAvailabilityBundle(
  // Reads only: a query's ctx serves too (the Equipment add popover's `n of m free`).
  ctx: Pick<QueryCtx, "db">,
  modelId: string,
  orgId: string,
): Promise<ModelAvailabilityBundle> {
  const [modelDoc, assetsRaw, bulksRaw, lineRaw] = await Promise.all([
    ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", modelId)).unique(),
    ctx.db.query("assets").withIndex("by_modelId", (q) => q.eq("modelId", modelId)).collect(),
    ctx.db.query("bulkAssets").withIndex("by_modelId", (q) => q.eq("modelId", modelId)).collect(),
    // VERSION-SCOPE: all-versions read (by_modelId is not a by_versionId-family
    // index — it collects a model's lines across every project AND every
    // version of each project). Join-filtered to each line's own project's
    // LIVE version below (#1228 "Availability read cost": keep the join
    // filter rather than pushing into the index yet; scanned-rows budget
    // registered in docs/exceptions.md).
    ctx.db.query("projectLineItems").withIndex("by_modelId", (q) => q.eq("modelId", modelId)).collect(),
  ]);

  const orgLines = lineRaw.filter((r) => r.organizationId === orgId);
  const projectIds = [...new Set(orgLines.map((li) => li.projectId))];
  const projectDocs = await Promise.all(
    projectIds.map((pid) =>
      ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", pid)).unique(),
    ),
  );
  const projects = projectDocs.filter(
    (p): p is NonNullable<typeof p> => !!p && p.organizationId === orgId,
  );
  const liveVersionByProject = new Map(projects.map((p) => [p.id, p.liveVersionId]));
  // The join filter: a line only counts toward availability if it belongs to
  // its OWN project's live version — a non-live version's booking (once
  // materialization exists) must never affect stock math.
  const lines = orgLines.filter((li) => li.versionId != null && li.versionId === liveVersionByProject.get(li.projectId));

  return {
    model: modelDoc && modelDoc.organizationId === orgId ? modelDoc : null,
    // Org-filter as well as isActive: by_modelId is a GLOBAL index (CLAUDE.md rule),
    // and the server enforcement path reads org-scoped (getActiveAssetsByModel). Without
    // this, a cross-org asset sharing the modelId would inflate effectiveStock and let an
    // overbook through.
    activeAssets: assetsRaw.filter((a) => a.organizationId === orgId && a.isActive !== false),
    activeBulkAssets: bulksRaw.filter((b) => b.organizationId === orgId && b.isActive !== false),
    lines,
    projects,
  };
}

export interface ModelAvailability {
  totalStock: number;
  effectiveStock: number;
  unavailable: number;
  booked: number;
  available: number;
  assetType: "SERIALIZED" | "BULK";
}

/**
 * PURE model availability — mirrors `src/server/line-items.ts:192-252`
 * (== `checkAvailability:1332-1431`). `booked` sums non-cancelled, non-sub-hire
 * lines on overlapping live projects (dated) or on `excludeProjectId` (dateless).
 * `available = max(0, effectiveStock - booked)`.
 *
 * NOTE: dated `booked` INCLUDES `excludeProjectId`'s own lines (parity:
 * checkAvailability's booked includes this project; excludeProjectId only shapes
 * the conflicts list, which enforcement doesn't consult).
 */
export function computeModelAvailability(
  bundle: ModelAvailabilityBundle,
  opts: {
    rentalStart: number | null;
    rentalEnd: number | null;
    excludeProjectId: string;
  },
): ModelAvailability {
  const { model, activeAssets, activeBulkAssets, lines, projects } = bundle;
  const { rentalStart, rentalEnd, excludeProjectId } = opts;
  const hasDates = rentalStart != null && rentalEnd != null;

  const assetType = resolveModelAssetType(model?.assetType, activeBulkAssets.length > 0, activeAssets.length > 0);
  const modelForBreakdown = {
    assetType,
    assets: activeAssets.map((a) => ({ status: a.status ?? "AVAILABLE" })),
    bulkAssets: activeBulkAssets.map((ba) => ({ totalQuantity: ba.totalQuantity ?? 0 })),
  };

  // WS11 (#950) — a SALE line never counts as rental demand. NEW_STOCK draws
  // from `Model.saleStockQuantity`, a wholly separate pool. FROM_RENTAL_STOCK
  // already removed the unit from the rental pool at sale time (asset ->
  // SOLD / bulkAsset.totalQuantity decremented via saleStock.ts), which is
  // reflected in `effectiveStock` above — counting it here too would
  // double-subtract it and pencil a phantom overbooking on the rental model.
  let overlapping: Doc<"projectLineItems">[];
  if (hasDates) {
    // WS2 (#941) — each CANDIDATE project's overlap is tested against its PROJECT
    // window (getProjectWindow; falls back to rental when unset), not its rental
    // window directly.
    const conflictProjectIds = new Set(
      projects
        .filter((p) => {
          if (p.isTemplate) return false;
          if (DEAD_PROJECT_STATUSES.includes(p.status ?? "")) return false;
          const { start, end } = getProjectWindow(p);
          return start != null && end != null && start <= rentalEnd && end >= rentalStart;
        })
        .map((p) => p.id),
    );
    overlapping = lines.filter(
      (li) =>
        li.status !== "CANCELLED" &&
        li.subHireId == null &&
        li.type !== "SALE" &&
        conflictProjectIds.has(li.projectId),
    );
  } else {
    overlapping = lines.filter(
      (li) =>
        li.status !== "CANCELLED" &&
        li.subHireId == null &&
        li.type !== "SALE" &&
        li.projectId === excludeProjectId,
    );
  }

  const booked = overlapping.reduce((sum, li) => sum + stockBackedQty(li), 0);
  const { totalStock, effectiveStock, unavailable } = computeStockBreakdown(modelForBreakdown);
  const available = Math.max(0, effectiveStock - booked);

  return { totalStock, effectiveStock, unavailable, booked, available, assetType };
}

// ─── Dated asset double-booking (mirror of line-items.ts:107-158) ─────────────

/**
 * Dated-only asset double-booking. Returns the FIRST other-project doc the asset is
 * booked on during `[rentalStart, rentalEnd]` (via a legacy `line.assetId` row OR a
 * live unit), or null. Bounded to the asset's referenced projects (parity-equivalent
 * to the server's whole-org `getProjectsByOrg` conflictSet, which is only ever probed
 * by `conflictSet.has(assetLine.projectId)`).
 */
export async function findAssetConflict(
  // Reads only: a query's ctx serves too (the smart scanner's swap suggestions).
  ctx: Pick<QueryCtx, "db">,
  opts: {
    assetId: string;
    orgId: string;
    excludeProjectId: string;
    rentalStart: number;
    rentalEnd: number;
  },
): Promise<Doc<"projects"> | null> {
  const { assetId, orgId, excludeProjectId, rentalStart, rentalEnd } = opts;

  // VERSION-SCOPE: all-versions read (by_assetId is not a by_versionId-family
  // index) — join-filtered below against each line's own project's LIVE
  // version, same pattern as loadModelAvailabilityBundle above (#1228).
  const [assetLines, assetUnits] = await Promise.all([
    ctx.db.query("projectLineItems").withIndex("by_assetId", (q) => q.eq("assetId", assetId)).collect(),
    ctx.db.query("projectLineItemUnits").withIndex("by_assetId", (q) => q.eq("assetId", assetId)).collect(),
  ]);
  const lines = assetLines.filter((l) => l.organizationId === orgId);
  const units = assetUnits.filter((u) => u.organizationId === orgId && u.status !== "RETURNED");

  // Batch-fetch the line items backing the asset's live units (one read each).
  const unitLineIds = [...new Set(units.map((u) => u.lineItemId))];
  const unitLineDocs = await Promise.all(
    unitLineIds.map((lid) =>
      ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", lid)).unique(),
    ),
  );
  const unitLines = unitLineDocs.filter(
    (l): l is NonNullable<typeof l> => !!l && l.organizationId === orgId,
  );

  // Referenced-only projects: the ones the asset's (non-cancelled) lines/units point
  // at. conflictSet only probes these projectIds, so fetching just them is parity.
  const projectIds = [
    ...new Set([...lines, ...unitLines].filter((l) => l.status !== "CANCELLED").map((l) => l.projectId)),
  ];
  const projectDocs = await Promise.all(
    projectIds.map((pid) =>
      ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", pid)).unique(),
    ),
  );
  const projectMap = new Map<string, Doc<"projects">>();
  const conflictSet = new Set<string>();
  for (const p of projectDocs) {
    if (!p || p.organizationId !== orgId) continue;
    projectMap.set(p.id, p);
    if (p.id === excludeProjectId) continue;
    if (p.isTemplate) continue;
    if (DEAD_PROJECT_STATUSES.includes(p.status ?? "")) continue;
    // WS2 (#941) — candidate's PROJECT window, not rental directly.
    const { start, end } = getProjectWindow(p);
    if (start == null || end == null) continue;
    if (start <= rentalEnd && end >= rentalStart) {
      conflictSet.add(p.id);
    }
  }

  // The join filter: only a line/unit belonging to its own project's LIVE
  // version can create a conflict.
  const isLive = (row: { projectId: string; versionId?: string | null }): boolean =>
    row.versionId != null && row.versionId === projectMap.get(row.projectId)?.liveVersionId;
  const lineConflict = lines.find(
    (li) => li.status !== "CANCELLED" && conflictSet.has(li.projectId) && isLive(li),
  );
  const unitConflictProjId = unitLines.find(
    (ul) => ul.status !== "CANCELLED" && conflictSet.has(ul.projectId) && isLive(ul),
  )?.projectId;
  const conflictProjId = lineConflict?.projectId ?? unitConflictProjId;
  return conflictProjId ? (projectMap.get(conflictProjId) ?? null) : null;
}

// ─── Dated kit clash: its own bookings, and units borrowed out of it ──────────

/**
 * Why a kit cannot go on a dated job. `booking`: the kit itself is on an overlapping job. `borrow`: one of its member
 * units is on an overlapping job's other lines. `unknown`: the borrow read was cut, so the answer is not known and the
 * write is refused (fail closed); there is no project to name.
 */
export type KitClash =
  | { project: Doc<"projects">; via: "booking" | "borrow"; assetTag?: string }
  | { project: null; via: "unknown"; assetTag?: undefined };

/** The one wording for a borrow / unknown clash (a booking clash keeps each caller's own existing text). */
export function kitBorrowClashMessage(kitTag: string, clash: KitClash): string {
  if (clash.via === "unknown") return `Kit ${kitTag}: could not check borrowed members, try again`;
  return `Kit ${kitTag}: ${clash.assetTag} is on job #${clash.project.projectNumber ?? clash.project.id}`;
}

/**
 * THE kit-clash rule (R-3.1: `kitsList.kitClash`, `addKitNative` and the group-template apply all call it).
 * 1. Dated booking: the FIRST other-project doc the kit is booked on (a non-cancelled, non-child parent kit line on the
 *    project's LIVE version) during `[rentalStart, rentalEnd]`.
 * 2. Else a borrow: a serialised member unit held by another job whose hold window overlaps, or has no dates.
 * Bounded to the kit's referenced projects (parity-equivalent to a whole-org conflictSet).
 */
export async function findKitConflict(
  ctx: Pick<QueryCtx, "db">,
  opts: {
    kitId: string;
    orgId: string;
    excludeProjectId: string;
    rentalStart: number;
    rentalEnd: number;
    now: number;
  },
): Promise<KitClash | null> {
  const booking = await findKitBookingConflict(ctx, opts);
  if (booking) return { project: booking, via: "booking" };
  const borrows = await loadBorrowedMembers(ctx, opts.orgId, opts.kitId, unlimitedBudget(), opts.now);
  if (borrows === null) return { project: null, via: "unknown" };
  const hit = borrows.find(
    (b) =>
      b.projectId !== opts.excludeProjectId &&
      (b.holdStart === null || b.holdEnd === null || (b.holdStart <= opts.rentalEnd && b.holdEnd >= opts.rentalStart)),
  );
  if (!hit) return null;
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", hit.projectId)).first();
  if (!project || project.organizationId !== opts.orgId) return null;
  return { project, via: "borrow", assetTag: hit.assetTag };
}

const isLiveOrgProject = (p: Doc<"projects"> | null, orgId: string): p is Doc<"projects"> =>
  !!p && p.organizationId === orgId && !p.isTemplate && !DEAD_PROJECT_STATUSES.includes(p.status ?? "");

/**
 * The kit's live bookings: its parent lines (not kit children, not cancelled) on a non-template, non-dead project of the org,
 * where the line is on that project's LIVE version. THE one rule for "kit booked on a job", dated or not (R-3.1).
 */
export async function liveKitBookings(
  ctx: Pick<QueryCtx, "db">,
  orgId: string,
  kitId: string,
): Promise<{ line: Doc<"projectLineItems">; project: Doc<"projects"> }[]> {
  // VERSION-SCOPE: all-versions read (by_kitId is not a by_versionId-family
  // index) — join-filtered below against each line's own project's LIVE
  // version (#1228).
  const kitLinesRaw = await ctx.db
    .query("projectLineItems")
    .withIndex("by_kitId", (q) => q.eq("kitId", kitId))
    .collect();
  const kitLines = kitLinesRaw.filter((li) => li.organizationId === orgId && li.kitId === kitId && !li.isKitChild && li.status !== "CANCELLED");
  const projectIds = [...new Set(kitLines.map((li) => li.projectId))];
  const projectDocs = await Promise.all(projectIds.map((pid) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", pid)).unique()));
  const projectMap = new Map<string, Doc<"projects">>();
  for (const p of projectDocs) if (isLiveOrgProject(p, orgId)) projectMap.set(p.id, p);
  const out: { line: Doc<"projectLineItems">; project: Doc<"projects"> }[] = [];
  for (const line of kitLines) {
    const project = projectMap.get(line.projectId);
    if (project && line.versionId != null && line.versionId === project.liveVersionId) out.push({ line, project });
  }
  return out;
}

/** Any live booking of the kit on a job other than `excludeProjectId` (the dateless borrowing job has no window to test). */
export async function kitBookedOnAnotherJob(ctx: Pick<QueryCtx, "db">, orgId: string, kitId: string, excludeProjectId: string): Promise<boolean> {
  return (await liveKitBookings(ctx, orgId, kitId)).some((b) => b.project.id !== excludeProjectId);
}

async function findKitBookingConflict(
  ctx: Pick<QueryCtx, "db">,
  opts: { kitId: string; orgId: string; excludeProjectId: string; rentalStart: number; rentalEnd: number },
): Promise<Doc<"projects"> | null> {
  const { kitId, orgId, excludeProjectId, rentalStart, rentalEnd } = opts;
  const hit = (await liveKitBookings(ctx, orgId, kitId)).find(({ project }) => {
    if (project.id === excludeProjectId) return false;
    // WS2 (#941) — candidate's PROJECT window, not rental directly.
    const { start, end } = getProjectWindow(project);
    return start != null && end != null && start <= rentalEnd && end >= rentalStart;
  });
  return hit?.project ?? null;
}
