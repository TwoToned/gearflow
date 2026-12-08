# Project Versioning v2 — Phase 1 (schema + backfill) + Phase 2 (index rename + reads) + Phase 3 (the verb set)

> _Owner: Jayden Nawotka · Last reviewed: 2026-09-16 (review quarterly — POLICY.md R-5.5)_

Parent #1221. Phase 1 is #1226 (below); Phase 2 is #1228 (its own section
further down); Phase 3 is #1229 (its own section at the bottom). Plan:
`docs/designs/project-versioning-v2.md` §4.2, §4.4, §4.8, §4.9, §6, §7 (lives
on a separate integration branch — not merged to `main` yet).

## What this is, and what it is NOT

This is a **separate, newer program** from [FEATUREDOCS/70's Project Version
Switcher](./70-project-version-switcher.md) — read that callout box before
touching either. The existing switcher runs entirely on `projects.revision`/
`liveRevision` (two plain numbers) plus whole-project JSON snapshots
(`projectSnapshots`/`projectSnapshotEntries`). This program's eventual goal
(later phases) is to replace that with a real `projectVersions` table — one
row per version, an actual entity a child row can point at — so a version
switch doesn't require reconstructing state from a JSON blob.

**Phase 1 (this phase, #1226) ships alone, ahead of everything else in
#1221, and is purely additive:**

- A new `projectVersions` table.
- New optional columns: `projects.liveVersionId`, and `versionId`/
  `lineageId` on `projectCategories`, `projectGroups`, `projectLineItems`,
  `projectServices`, `categorySlots`.
- A one-time backfill (`convex/backfillProjectVersions.ts`, driver
  `scripts/convex-backfill-project-versions.ts`) that gives **every**
  project — templates included — exactly one `projectVersions` row
  (`number: 1`, `contentState: "ready"`), points `liveVersionId` at it, and
  stamps `versionId`/`lineageId` on every one of that project's current
  child rows (`lineageId` = the row's own `id`, i.e. every row's lineage
  starts at itself).
- **Nothing else in the app reads any of this yet.** The switcher above,
  every document renderer, recalc, the Equipment/Labour/Finance tabs — all
  keep working exactly as before. A later phase of #1221 wires reads up to
  the new table; only then does this doc (and FEATUREDOCS/70) get rewritten
  to describe the new read path.

## The schema (`convex/schema.ts`)

```ts
projectVersions: {
  id, organizationId, projectId,
  number: number,                    // v1..vN, allocated PER PROJECT, never reused
  label?: string,                    // ≤60, mirrors quotes.label
  basedOnVersionId?: string,
  createdAt, createdById,
  contentState: "ready" | "missing", // "missing" = un-capturable pre-versioning history (a later phase)
  // PLAN FIELDS — populated only on a NON-live version (a later phase's swap
  // model); a live version's plan lives on `projects` itself.
  rentalStartDate?, rentalEndDate?, projectStartDate?, projectStartTime?,
  projectEndDate?, projectEndTime?, loadIn*/event*/loadOut* dates,
  billingWeeksOverride?, billingDaysOverride?, taxRate?, discountPercent?,
  discountAmount?, depositPercent?, clientId?, clientContactId?, locationId?,
  siteContactName?, siteContactPhone?, siteContactEmail?,
  type?, description?, crewNotes?, internalNotes?, clientNotes?,
}
  .index("by_projectId_number", ["projectId", "number"])
  .index("by_organizationId", ["organizationId"])
  .index("by_cuid", ["id"])
```

No totals fields (a non-live version's totals depend partly on live crew
assignments and sub-hire costs matched by lineage, R-3.1 — see
`convex/lib/recalc.ts`). No `pricingLocked` (that's one boolean on
`projects`, a later phase).

`projects.liveVersionId?: string` is the live pointer, optional on arrival
(narrowing it to required is a later step, once the backfill is proven
complete in prod). It is a DIFFERENT field from the existing `liveRevision`
— the two coexist through this phase and are not reconciled.

## The backfill

`convex/backfillProjectVersions.ts`, paginated + `apply`-gated, same shape
as `backfillQuoteRevisions.ts`/`backfillProjectLiveRevision.ts`. Per project
(**templates included**, unlike those two):

1. Insert one `projectVersions` row, `number: 1` — the only number this
   phase ever allocates, which is what makes per-project uniqueness hold "by
   construction" (Convex indexes carry no uniqueness constraint on their
   own).
2. `projects.liveVersionId` ← that row's id.
3. Stamp `versionId`/`lineageId` on every current `projectCategories`/
   `projectGroups`/`projectLineItems`/`projectServices`/`categorySlots` row
   belonging to that project (`categorySlots` has no `projectId` of its own
   — resolved via the project's own categories, a PARENT_JOIN read).

`label` derives from the project's most recently SENT quote's own `label`
(`quotes.label`, #1085) if one exists, else the generic `"Version 1"`.

**Idempotency** — NOT the `createIfMissing` mirror-write convention (this
table has no Prisma model to mirror; it's fresh internal-mutation code, same
category as `serviceSchedules`). Instead: every write for one project (the
version insert + the `liveVersionId` patch + every child stamp) happens
inside a single mutation invocation, which Convex commits atomically — so
`project.liveVersionId != null` is a sufficient "already fully migrated"
gate with no partial-migration state possible. A second run is a no-op.

`convex/lib/projectVersionState.ts` holds the org-checked read helpers
(`listProjectVersions`/`findVersionByNumber`) the backfill's own idempotency
check and verification query use — `by_projectId_number` is a global index
(R-8.4.3: a `projectId` cuid is not itself partitioned by org), so every
read through it re-checks `organizationId` against the caller's own org
before returning a row. Covered by `convex/backfillProjectVersions.test.ts`'s
cross-tenant block, which proves a `projectId` collision across two orgs
never leaks a foreign row. (Phase 2 removed the file's third helper,
`listOrgVersions` — an unused, genuinely org-wide `by_organizationId` scan
with no caller anywhere; the collect-ratchet, POLICY.md R-9.8, flagged it as
new unjustified debt the moment Phase 2's own baseline tightened, and
deleting dead code beat marking it "safe".)

## Testing

- `convex/backfillProjectVersions.test.ts` — one version + `liveVersionId`
  per project (templates included), `number` always 1, every child table
  (including the `categorySlots` PARENT_JOIN case) gets stamped, label
  derivation, dry-run writes nothing, idempotent re-run, the verify query's
  cross-project-pointer check (a `liveVersionId` planted to point at a
  DIFFERENT project's version is flagged), and the cross-tenant read-safety
  block for `listProjectVersions`/`findVersionByNumber`.

## Phase 2 (#1228) — the deliberate breaking change: `by_projectId` → `by_versionId`

Phase 1 only ADDED columns; Phase 2 is the phase that makes them load-bearing.
`by_projectId` was **deleted** from the four tables Phase 1 tagged
(`projectCategories`, `projectGroups`, `projectLineItems`, `projectServices`
— `categorySlots` never had one, see its own schema.ts comment) and replaced
with a `by_versionId` family (`by_versionId`, `by_versionId_lineageId`, and
every renamed composite: `by_versionId_status`, `by_versionId_sortOrder`,
`by_versionId_type`, `by_versionId_date`). This is deliberate: every read
site through the old index became a compiler error, so the migration is
compiler-enumerated and exhaustive rather than "found by grep, hopefully all
of them."

### The three-way read classification

Every migrated call site fell into one of three buckets
(`docs/designs/project-versioning-v2.md` §4.9), resolved through the ONE
shared module, `convex/lib/versionScope.ts`:

1. **LIVE-ONLY** (the large majority — 54 production `liveRows(...)` call
   sites) — `liveRows(ctx, project, table)`, the project's current live
   version only. The default for a read that never had a reason to look at a
   non-live version.
2. **VERSION-AWARE** (8 functions took a new, additive-only `versionId`
   argument) — `versionRows(ctx, table, targetVersionId)` where
   `targetVersionId = resolveVersionId(project, versionId)` defaults to live
   when the caller doesn't supply one: `equipmentTab.bundle`,
   `projectEquipment.bundle`/`browserBundle`, and `projectCategories`/
   `projectGroups`/`projectLineItems`/`projectServices`'s own
   `listByProject`. 33 production `versionRows(...)` call sites in total
   (VERSION-AWARE reads plus every GENUINELY-ALL-VERSIONS site below, which
   also goes through `versionRows` per version).
3. **GENUINELY-ALL-VERSIONS** (11 sites, each carrying a
   `// VERSION-SCOPE: all-versions — <reason>` comment for
   `scripts/version-scope-ratchet.mjs` to find) — a project delete cascade
   (`projectWrites.ts`'s `deleteNative`/`deleteTemplateNative`,
   `projectCategories.ts`'s `deleteAllForProjectCore`) has to purge EVERY
   version's rows, not just the live one; `activationMilestones.ts`'s
   "has this org ever added equipment" check is intentionally
   version-agnostic; `backfillProjectVersions.ts`'s own pre-migration row
   scan can't use `by_versionId` at all (a row with no `versionId` yet is
   exactly what it's looking for).

`resolveLiveVersionIdForProject(ctx, projectId, orgId)` is the convenience
form for a write call site that only has `projectId`/`orgId` in scope (no
`Doc<"projects">` already loaded) and needs the live version id to stamp
onto a brand-new row.

### The other half: insert-side stamping + project-creation bootstrap

Just as load-bearing as the read migration, and not explicitly called out in
the index rename itself: every production `ctx.db.insert` into the four
tables now stamps `versionId` (defaulting to the project's live version) and
`lineageId` (defaulting to the row's own new id) — otherwise a newly-created
row would be invisible to every `by_versionId`-family read from the moment
it's written. And every project-CREATING write path
(`projectWrites.createNative`/`duplicateNative`/`saveAsTemplateNative`, the
legacy `projects.ts` mirror CRUD, `wooCommerceInternal.ts`'s order-ingest
project create) now calls `convex/lib/projectVersionState.ts`'s
`createLiveVersionForProject` immediately after inserting the project row —
bootstrapping version 1 + `liveVersionId`. Without this, a brand-new project
created after Phase 2 ships would have no `liveVersionId` and every read on
it would throw. `duplicateNative`/`saveAsTemplateNative` also stamp a FRESH
`lineageId` (not inherited from the source) on every copied row — a
duplicate project starts its own lineage.

### The recalc split (D59)

`convex/lib/recalc.ts`'s `recalcProjectTotals` split into three layers,
mirroring `availabilityCore.ts`'s existing bundle/compute split:
`loadTotalsBundle(ctx, projectId, orgId, orgDefaultTaxRate, versionId?)`
(reads, via `resolveVersionId`/`versionRows`) → `computeTotals(bundle)`
(PURE arithmetic, unchanged, exactly one definition — grep-provable, no
second copy) → `recalcProjectTotals(ctx, projectId, orgId, orgDefaultTaxRate,
now)` (LIVE-ONLY persist half, calls `loadTotalsBundle` with no `versionId`).
`convex/recalcSplit.differential.test.ts` proves the split computes IDENTICAL
totals to the pre-split implementation, plus a version-isolation case (a V1
booking must never affect a V2 computation on the same project).

### Availability read cost — join-filter, not index-push (yet)

`by_modelId`/`by_assetId`/`by_kitId` on `projectLineItems` are NOT
`by_versionId`-family indexes — they intentionally span every project AND
every version of each project (that's the point: "is this model/asset/kit
booked anywhere"). `convex/lib/availabilityCore.ts`'s
`loadModelAvailabilityBundle`, `findAssetConflict`, and `findKitConflict`
now **join-filter** each row against its own project's live version AFTER
loading (never at the index level) — a booking on a non-live version must
never affect stock math. The scanned-rows cost of keeping this a join-filter
rather than a narrower index is registered in `docs/exceptions.md` (R-9.8,
`backfillProjectVersions.ts` row — the sibling org-wide scan in the same
family). **Not every `by_modelId`/`by_assetId`/`by_kitId`/`by_organizationId`
read across the codebase got this same join-filter treatment in Phase 2** —
see "What's deferred" below.

### The viewed-version copy-parity guarantee

`equipmentTab.ts`'s `readEquipmentTab` is ONE function, parameterised only
by which version's rows it reads (`versionId?` → `resolveVersionId`,
defaulting to live) — there is no second code path, no "if this were live"
branch, no extra field on the response when viewing a non-live version.
`convex/equipmentTabVersionParity.test.ts` proves this isn't just true by
inspection: it materializes a non-live sibling version (see below) with
equivalent content and asserts `equipmentTab.bundle`'s response is
structurally IDENTICAL either way — same top-level keys, same row counts,
same per-row field set and values (once the by-design clone-identity fields
— fresh id/versionId/lineageId — are stripped).

### §6 step 2 — materialization (`materializeVersionRowsNative`)

`convex/projectVersionsWrites.ts`'s `materializeVersionRowsNative` (SERVICE-
only, no UI yet) gives a non-live `projectVersions` row REAL,
`by_versionId`-tagged rows of its own by cloning a source version's
`projectCategories`/`projectGroups`/`projectLineItems`/`projectServices`
rows — every cloned row gets a fresh `id` but KEEPS the source row's
`lineageId` (so `by_versionId_lineageId` can find "the same line" across
versions), and in-clone-set FK references (`categoryId`/`groupId`/
`parentLineItemId`) are rewritten through an old-id→new-id map so a
materialized child never points at a parent that only exists in the source
version. Refuses to target the project's own live version (its rows already
exist) and refuses to double-materialize a version that already has rows.
**Does NOT clone `categorySlots`** (slot ordering) — a materialized version
is correct on membership but starts with no recorded order; extend this
before relying on it for anything order-sensitive. See the mutation's own
file-level comment for the full deploy-order constraint (this backfill-then-
schema ordering has been validated only against `convex-test` fixtures in
this session's sandbox, never a real Convex deployment) and
`convex/versionMaterialize.test.ts` for its test coverage.

### CI gates added this phase

- `scripts/version-scope-ratchet.mjs` — mirrors `xtenant-bycuid-ratchet.mjs`'s
  shape for a sibling hazard: a read of one of the five tables through a
  non-`by_versionId`-family index (other than `by_cuid`, trivially safe) with
  no `VERSION-SCOPE` marker in its enclosing declaration. Baseline dropped
  78 → 32 over the phase (`categorySlots`' PARENT_JOIN reads and
  `by_parentLineItemId`/`by_categoryId` child-inherits-parent-version reads
  marked safe with a reasoned comment); the remaining 32 are real,
  UNRESOLVED version-scope risk — see "What's deferred" below, and do not
  mark a new site "safe" without actually verifying it the way
  `availabilityCore.ts`'s three functions were.
- `convex/versionScopeExhaustive.test.ts` — registry-driven exhaustive sweep
  (mirrors `xtenantExhaustive.test.ts`'s shape): seeds a project with a live
  version and a non-live sibling holding a distinguishable row in each of the
  four tables, then calls every registered project-scoped query with the
  DEFAULT (no `versionId`) args and asserts the non-live row never appears
  anywhere in the response JSON — not just top-level arrays, nested
  composite bundles (`equipmentTab.bundle`, `projectDetail.bundle`,
  `warehouseDetail.bundle`, …) too.

### What's deferred (honest gap, not silently swept under the rug)

The 32 remaining `version-scope-ratchet.mjs` offenders (`node
scripts/version-scope-ratchet.mjs --list`) are genuine, UNFIXED version-scope
risk, not merely unmarked: mostly `by_modelId`/`by_assetId`/`by_kitId`/
`by_bulkAssetId`/`by_supplierId`/`by_subHireId`/`by_crewRoleId` reads on
`projectLineItems`/`projectServices` in `availability.ts`,
`availabilityCheck.ts`, `overbookingBoard.ts` (a second `by_modelId` site
beyond the three `availabilityCore.ts` functions this phase DID fix),
`kits.ts`/`kitDetail.ts`/`kitWrites.ts`, `assetDetail.ts`/`assetWrites.ts`,
`warehouseOps.ts`, `returnsLookup.ts`, `suppliers.ts`/`suppliersWrites.ts`,
plus a handful of `by_organizationId*` org-wide scans
(`projectLineItems.ts`/`projectCategories.ts`/`projectServices.ts`'s legacy
mirror `list()`, `reservationConflicts.ts`, `warehouseReturns.ts`). Each
would need the SAME kind of real join-filter work
`loadModelAvailabilityBundle`/`findAssetConflict`/`findKitConflict` got, not
a rubber-stamped marker — deferred to a follow-up rather than rushed, per
this phase's own "prioritize correctness over checking every box" guidance.
The ratchet keeps this debt visible and non-growing (CI fails on a NEW
unmarked site) rather than hidden.

## Phase 3 (#1229) — the real verb set: `convex/versions.ts`

Phase 3 is the backend half of "make live + the version verbs": it replaces
promote-as-restore with a pointer flip and collapses three overlapping
"create a version" mutations into one, ALL on the real `projectVersions`
table Phase 1/2 built (not the older `projects.revision`/`liveRevision` +
`projectSnapshots` JSON-blob program, FEATUREDOCS/70, which Phase 3 leaves
running in parallel — see "What got deleted, and what didn't" below). No UI
in this phase — that's Phase 5, per the tracking issue's own scope.

### The verb table (design §4.4)

| Verb | Server | Replaces |
|---|---|---|
| New version | `versions.createNative({ organizationId, projectId, fromVersionId?, label? })` | `projectVersionsWrites.saveVersionNative`, `quotesWrites.repriceFromRevisionNative` (`quotesWrites.newVersionNative` itself is untouched — see below) |
| Make live | `versions.makeLiveNative({ organizationId, projectId, versionId })` | `projectVersionsWrites.promoteRevisionNative` |
| Rename | `versions.setLabelNative({ organizationId, projectId, versionId, label? })` | — |
| Delete | `versions.deleteNative({ organizationId, projectId, versionId })` | `quotesWrites.deleteDraftNative`, `quotesWrites.deleteVersionNative` |

`createNative` copies `fromVersionId`'s plan graph via `copyPlanGraph`
(`convex/lib/versionGraph.ts`) into a fresh, non-live `projectVersions` row —
the live tables/pointer are never touched, so it's safe to call from any
state, any number of times. `fromVersionId` defaults to the project's current
live version ("the version you're looking at"). The version-number allocator
reads the project's current MAX existing number and adds one — per
schema.ts's own prescription for this table (no separate persistent counter
the way the older `projects.revision` is one) — so a number CAN be reused
after its version is deleted; this is a deliberate consequence of that
design, not a bug (a deleted version's number was never live and nothing
that survives the delete still references it).

### `copyPlanGraph` — the shared clone primitive

`convex/lib/versionGraph.ts`'s `copyPlanGraph(ctx, {sourceVersionId,
targetVersionId})` is the ONE row-cloning implementation (R-3.1) shared by
`versions.createNative` and Phase 2's `materializeVersionRowsNative` (which
now calls it too, instead of carrying its own copy of the same fresh-id/
preserved-lineageId/FK-rewrite logic). It enforces a SIZE BUDGET
(`MAX_CLONABLE_PLAN_ROWS = 3000`, well under Convex's 8,192-doc/16MiB
transaction ceiling) and throws `ConvexError("VERSION_TOO_LARGE")` BEFORE
inserting anything, rather than failing partway through — a version too
large to clone in one transaction is refused, not partially copied.

### `makeLiveNative` — a pointer flip, not a restore

```
makeLiveNative({ versionId: K })     // K ≠ liveVersionId, K.contentState === "ready"
 1. permission check (project:update)   // NO lock gate (D37/D39) — a pointer flip is not
                                        // a destructive restore, so there is nothing for a
                                        // lock to protect. danger:"high", fully logged.
 2. outgoing = liveVersionId; incoming = K
 3. carry reality by lineageId          // generalises convex/projectLineItems.ts ~L930-965
                                        //   (units + check records; also maintenance links + threads)
 4. swap plan fields (§4.2) — the live version's live on `projects`, the outgoing one's
    move onto its own projectVersions row
 5. liveVersionId = K
 6. recalcVersionTotals(K)  → writes projects.*; re-derive availability; overbooking re-check
```

(The same 6-step diagram lives as an ASCII comment block directly in
`makeLiveNative`'s own source, per this phase's acceptance criteria.)

Because nothing is overwritten, there is no auto-capture step (the older
`PRE_PROMOTE` "Auto-saved before switching to vN" quote rows are gone along
with `promoteRevisionNative` itself), and **making a version live is never
blocked by an issued invoice** (D6) — the invoiced total stays whatever it
was; the balance invoice, when issued, reads whatever is live at that moment.
There is likewise no lifecycle-lock gate at all (D37/D39): a pointer flip
destroys nothing, so there's nothing for a lock to protect.

Step 6 reuses the EXISTING `recalcProjectTotals` (`convex/lib/recalc.ts`)
unchanged — since step 5 already flipped `project.liveVersionId` to `K`
before step 6 runs, the LIVE-ONLY recalc naturally reads `K`'s own rows. No
bespoke "recalc a specific version" function was written for this (R-3.1).
Availability/overbooking re-derivation on a moved rental window reuses the
same `deriveDateMoveConflicts` logic the deleted `promoteRevisionNative` used
(ported into `convex/versions.ts`, ratchet on `docs/exceptions.md`
unaffected — this is the identical board-aggregation approach, not a new
scanned-rows cost).

**Round-trip proof.** `convex/versions.test.ts` proves make-live is
symmetric: making v2 live then making v1 live again returns the project's
PLAN FIELDS to a byte-identical state (`versions.makeLiveNative — make-live
is a pointer flip — round trip v1 -> v2 -> v1 is byte-identical`). One
caveat the test seeds around deliberately: `discountAmount` is listed as a
PLAN FIELD on `projectVersions` (schema.ts, Phase 1) but is ALSO a
recalc-derived output on `projects` (`subtotal × discountPercent`,
`convex/lib/recalc.ts`) — every make-live re-derives it via
`recalcProjectTotals`, so it only stays byte-identical across a round trip
when the seed data was already internally consistent with the line items'
own subtotal. This is a pre-existing Phase 1 schema shape, not something
Phase 3 changed.

### Lineage re-pointing (step 3) — `convex/lib/versionReality.ts`

For each outgoing line with real-world footprint (`projectLineItemUnits`,
`checkRecords`, `maintenanceRecords`, `commentThreads` with
`targetType: "lineItem"`) — generalising `convex/projectLineItems.ts`'s
`mergeGroup` mutation (~L930-965), which re-points the same two tables
(units + check records) for the same reason (a line's identity changing
underneath its real-world footprint):

- **Match** (an incoming line shares the outgoing line's `lineageId`) →
  re-point every reality row onto the incoming line's id.
- **Incoming quantity < carried fulfilment** (units with
  `status: "CHECKED_OUT"`, e.g. 2 checked out, plan says 1) → **listed as a
  CONFLICT in the mutation's return value, never blocking** the make-live
  (design §4.4/D6's "list, don't block" rule applies here too) — a future
  UI phase renders `conflicts: string[]`.
- **No match** → the reality is orphaned: nobody in the incoming version
  planned this line at all. It stays on the job as a fresh, real
  `projectLineItems` row on the incoming version, flagged
  `unplanned: true` (a NEW field, `convex/schema.ts`) — the same structural-
  write allowance an on-site add gets, priced at `unitPrice: 0` (no price was
  ever agreed for it under the new plan) and carrying the SAME `lineageId` as
  the line it was orphaned from (so a later version swap can still find it by
  lineage). `projects.pricingLocked` doesn't exist yet (that's Phase 4), so
  there's no lock-exception to wire this into yet — just the unplanned-line
  creation itself, per this phase's own scope note.

Only `projectLineItems` reality is considered — categories/groups/services
have no real-world footprint of their own. `categorySlots` (ordering) is a
known, documented gap shared with `materializeVersionRowsNative` (Phase 2) —
out of scope here for the same reason.

### `deleteNative`

Refuses to delete the LIVE version (`VERSION_IS_LIVE` — make another version
live first). Otherwise hard-deletes the `projectVersions` row AND every row
it owns across the four plan tables (`VERSIONED_PLAN_TABLES`). This is safe
by construction: reality (units/checks/maintenance/threads) only ever sits on
the rows tagged with the CURRENT live version — `makeLiveNative`'s step 3
re-points every bit of it the moment a version stops being live, so a
non-live version's rows never have any live reality left to orphan by the
time anyone deletes them. Classified `danger: "high"` per the delete/archive
rubric (irreversible).

### What got deleted, and what didn't

**Deleted** (superseded by the verb table above, `agentOps` entries removed
with them): `projectVersionsWrites.saveVersionNative`,
`projectVersionsWrites.promoteRevisionNative` (and its `PRE_PROMOTE`
auto-capture machinery — `assertPromotePreconditions`/
`autoCaptureOutgoingRevision`), `quotesWrites.repriceFromRevisionNative`,
`quotesWrites.setQuoteProtectedNative`, `quotesWrites.deleteDraftNative`,
`quotesWrites.deleteVersionNative`. Also removed: `recallNative`'s
un-supersede branch (it assumed send-supersedes-across-REVISIONS, which
stops being the model once versioning moves onto the real `projectVersions`
table — `recallNative` itself is UNCHANGED otherwise, `restoredQuoteId`
stays in its return shape, always `null` now).

**NOT deleted, still the OLDER quote-revision program** (FEATUREDOCS/70,
unaffected by this phase — do not conflate the two):
`quotesWrites.sendNative`/`newVersionNative`/`recallNative`/
`markAcceptedNative`/`markDeclinedNative`/`deleteRecalledNative`/
`setQuoteLabelNative`,
`projectVersionsWrites.materializeVersionRowsNative` (Phase 2's SERVICE-only
primitive — now calls `copyPlanGraph` internally, behaviour unchanged),
`quotes.revisionStateForProject`, `projectVersionsRead.listVersions`, the
`projects.revision`/`liveRevision` pointer pair, and the entire
`projectSnapshots`/`projectSnapshotEntries` JSON-blob mechanism (its CAPTURE
half — the RESTORE half was deleted in Phase 4, see below). The
`quotes.protected` field and the checks against it in `recallNative`/
`deleteRecalledNative`/`correctQuoteNative` were, AT THE END OF PHASE 3,
UNCHANGED — only the mutation that could SET/CLEAR it
(`setQuoteProtectedNative`) was gone, so a row protected before Phase 3 (or
by `markAcceptedNative`'s own auto-protect-on-accept) stayed protected with
no way to un-protect it through the API. **Phase 4 (below) deletes the whole
protect/unprotect mechanism outright**, closing that interim gap by removing
the check rather than restoring a way to clear it — `unacceptNative` and
`correctQuoteNative`, listed above as surviving Phase 3, are themselves
deleted in Phase 4.

**UI callers left intentionally broken, with a clear note** (Phase 5's job to
rewire, not silently left calling a since-deleted function):
`src/hooks/use-project-version-writes.ts`'s `saveVersion`/`promoteRevision`
and `src/hooks/use-quote-writes.ts`'s `repriceFromRevision`/`deleteDraft`/
`deleteVersion`/`setProtected` now throw a clear, descriptive error instead
of calling a Convex function that no longer exists — every call site
(`version-switcher.tsx`'s "Add version", `promote-version-dialog.tsx`,
`delete-version-dialog.tsx`, `reprice-from-revision-dialog.tsx`,
`project-quote-rail.tsx`'s Protect toggle) already catches and toasts the
mutation's error message, so this surfaces as an ordinary "temporarily
unavailable" toast rather than a crash. The OLD system's argument shapes
(quote revision NUMBERS) don't map 1:1 onto the new verbs' `projectVersions`
row ids, so this isn't a mechanical rewire — real UI work for Phase 5.

### Testing

`convex/versions.test.ts` (all four verbs — RBAC, cross-org IDOR, template
rejection, `contentState: "missing"` rejection, the round-trip proof, lineage
match/no-match/conflict, D6, D37/D39), `convex/lib/versionGraph.test.ts`
(`copyPlanGraph`'s clone shape + the `VERSION_TOO_LARGE` size-budget throw),
`convex/quotesWrites.test.ts`/`convex/projectVersionsWrites.test.ts`/
`convex/projectVersionsEquipment.test.ts`/`convex/projectVersionsRead.test.ts`
updated for the deletions (several tests replaced `saveVersionNative`/
`setQuoteProtectedNative` calls with direct DB seeding of the same end state,
since those mutations no longer exist to call).

## Phase 4 (#1230) — pricing lock collapse: one boolean replaces the whole 4-tier system

Phase 4 is a **net-deletion** phase: it collapses the old 4-tier project lock
system (`LockTier`: `OPEN`/`FINANCE_LOCKED`/`JUSTIFY`/`HARD_LOCKED`,
quote-derived lock escalation, per-edit freeform justification, and
`projectUnlockSessions`) into a single field, `projects.pricingLocked`.

### The new model

```ts
projects.pricingLocked?: boolean       // absent = false
projects.pricingLockedAt?: number
projects.pricingLockedById?: string
projects.pricingLockedByName?: string  // denormalized, for display with no join
```

Applies to the **LIVE version only** — Phase 1-3's own invariant carries
straight through: a non-live `projectVersions` row is writable in every field
family regardless of this flag. The truth table (design §4, D-table):

| State | Money | Structure/plan/warehouse |
|---|---|---|
| Non-live version | allowed | allowed |
| Live, unlocked | allowed | allowed |
| Live, locked | **rejected** (`PRICING_LOCKED`) | allowed (new adds default `$0`, `pricedUnderLock: true`) |

`convex/lib/projectLocks.ts` is the shrunken successor to the whole old
module: `isLiveVersionRow`/`assertPricingUnlocked` (the one guard every
money-write mutation calls — `LOCKED_PROJECT_FIELDS`/`LOCKED_GROUP_FIELDS`/
`LOCKED_LINE_ITEM_FIELDS`/`LOCKED_SERVICE_FIELDS`/`LOCKED_CREW_FIELDS` are
UNCHANGED, only how they're gated changed), `defaultsToZeroOnInsert`/
`pricedUnderLockOnInsert`/`afterLockAuditMetadata` (the $0-default-on-insert
mechanics, also unchanged in behaviour), and `canUnlockPricing`/
`requireCanUnlockPricing` (D42) — the RENAMED successor to the old
`isHardLockOverrideAllowed`, same two-part audience shape (a role test OR the
project's own PM), with the role test swapped from a bare
`role === "owner" || role === "admin"` check to
`hasPermission(role, "invoice", "publish")`, which also admits `manager`.
`isConfirmedOrLater`/`crossesIntoSnapshotStatus` stay in the same file
(unrelated to pricing locking) — see `convex/lib/projectLocks.test.ts` for
the pure-logic truth table and `convex/projectLifecycleLocks.test.ts` for the
integration exercise across every gated entity family.

### Who raises/lowers the flag, and when

- **D54** — `versions.makeLiveNative` (the pointer flip) NEVER touches
  `pricingLocked`, in either direction. Verified: `versions.test.ts`.
- **D55** — `quotesWrites.sendNative` raises it, but ONLY when the quote it
  sends is the project's LIVE revision (which, by construction, is always
  true today — `sendNative` has no way to send anything else). Idempotent: a
  resend of an already-locked project leaves `pricingLockedAt`/
  `pricingLockedById` untouched.
- **D56** — `quotesWrites.recallNative` clears it, but ONLY for the LIVE
  version's quote — recalling an older, no-longer-live SENT revision (one a
  promote left behind) must not unlock a job whose CURRENT live revision is
  still out with the client.
- A `CONFIRMED` status transition (`projectWrites.updateStatusNative`) also
  raises it, idempotently, the same way `sendNative` does.
- **D57** — a status REVERT never clears it (only forward-raises, never
  auto-lowers) — "this job has a quote out" or "this job was confirmed" stays
  true regardless of a later revert. Only a person lowers the flag, via
  **`projectPricingLockWrites.unlockPricingNative`** (D42-gated,
  `danger: "high"` — the API dispatcher requires `confirm: true`, and Mira's
  tool surface never exposes a `confirm` parameter to the model, so an agent
  cannot self-approve clearing it). Its sibling, `lockPricingNative`
  (re-locking), is `danger: "low"` and ungated beyond ordinary
  `project:update` permission — softening nothing, since re-locking only
  starts rejecting FUTURE money writes.
- `#986`'s "confirming without an accepted quote" override
  (`projectWrites.updateStatusNative`) now reuses `canUnlockPricing` directly
  — the freeform justification text this override used to require is
  dropped; a permission check plus the standard `STATUS_CHANGE` audit row is
  the whole gate.

### What's deleted outright

`LockTier`/`resolveLockTier`/`TIER_BY_STATUS`/`lockTierForStatus`/
`LOCK_TIER_RANK`/`LockTierReason`/`quoteStateKeepsOpen`/`bypassQuoteLock`/
`assertLifecycleGuard`/`lifecycleAuditMetadata`/`requireHardLockOverrideAllowed`
(`convex/lib/projectLocks.ts`, rewritten); the `JUSTIFY` tier and its 32
`kind: "structural"` gate sites (every structural create/update/delete is now
UNCONDITIONALLY ungated — a status/lock check never blocks structure, only a
money write against a live, locked version does); `use-justified-mutation.ts`
and its two dialogs (`justification-dialog.tsx`, `unlock-session-dialog.tsx`);
the `projectUnlockSessions` table, `projectUnlockSessionsWrites.ts`
(`openNative`/`commitNative`/`discardNative`), `unlock-session-banner.tsx`;
`restoreProjectSnapshot`/`RestoreScope`/`RestoreArgs`/`RestoreResult` and
their `LOCKED_*_FIELDS`-diffing helpers in `convex/lib/projectSnapshots.ts`
(dead code once `discardNative` — its last caller — was gone; `PROMOTE`'s own
caller, `promoteRevisionNative`, was already deleted in Phase 3);
`quotesWrites.correctQuoteNative`/`unacceptNative` and the whole
protect/unprotect mechanism they and `markAcceptedNative`'s auto-protect
depended on (`quotes.protected`/`protectedAt`/`protectedById` stay on the
schema, marked DEPRECATED, only so a pre-#1230 row that still carries `true`
doesn't fail the schema push — nothing checks the field anymore).
`projectLocksRead.status` is rewritten from a `{tier, reason, revision,
liveRevision, quoteState}` shape to `{pricingLocked, pricingLockedAt,
pricingLockedByName, canUnlockPricing}`.

**Kept unchanged**: `LOCKED_*_FIELDS` lists, the `pricedUnderLock` field/badge
(`UnpricedBadge`), and the `LockedField`/`GatedButton` UI components — they
already took a generic `locked`/`gated` boolean + `reason` string, so no
component code needed to change, only what feeds them
(`src/lib/lock-copy.ts`'s `resolveLockCopy`/`formatLockElapsed`, rewritten
for the one-boolean shape; `useProjectPricingLock`, the renamed successor to
`useProjectLockStatus`).

### Agent/API surface

`project:unlock_session` is renamed `project:unlock_pricing`
(`convex/lib/agentArgs.ts`'s `UNLOCK_PRICING_SCOPE`/
`assertUnlockPricingAllowed`, called from `unlockPricingNative` — granted in
no preset, same "denied by default" posture as before). The `justification`
privileged-arg policy row survives with `agentAccess: "allowed"`, but its
`danger` drops from `high` to `low` and its `softens` field now says
"nothing" — the JUSTIFY tier it used to soften is gone. The argument itself
is deleted outright from every mutation that accepted it EXCEPT
`lineItemWrites.addNative` and `crewAssignmentsWrites.createNative`, which
keep it as an accepted-but-IGNORED field: both are wrapped by a stable/v1
curated MCP tool, and design §13 decision 12 (additive-only) forbids removing
a field from a stable operation's contract without a `/v2`. `PRICING_LOCKED`
replaces `FINANCIALS_LOCKED`/`PROJECT_LOCKED` and `FORBIDDEN_UNLOCK_PRICING`
replaces `FORBIDDEN_HARD_LOCK_OVERRIDE` in `src/lib/api/errors.ts`'s
published error-code vocabulary. The reachability floor
(`docs/api-coverage.md`) dropped from 572 to 570 — `correctQuoteNative`/
`unacceptNative`/the three `projectUnlockSessionsWrites` verbs are gone with
no like-for-like replacement; `lockPricingNative`/`unlockPricingNative`
partially offset it.

### A backfill, not a migration

`convex/backfillProjectPricingLock.ts` (paginated, `apply`-gated, same shape
as `backfillProjectVersions.ts`) sets `pricingLocked: true` for every project
whose live revision has a SENT/ACCEPTED/EXPIRED quote, or whose status is
CONFIRMED or later — the one-time "translate the old derived state into the
new stored boolean" step for every project that existed before this phase
shipped. A project created after this phase needs no backfill; the flag is
false by construction (absent) until a real event raises it.

### Known deviations / left for a human to weigh in on

- The finance-tab "your saved draft doesn't match the live invoiced state"
  divergence line (previously partly informed by lock tier) is derived on
  read from `pricingLocked` + the live quote/invoice state, not a new stored
  field — the UI wiring for it may lag this phase; the derivation itself is
  covered by a test.
- I-14/I-15 from the tracking issue (edge cases around a promoted-but-unsent
  revision interacting with the lock) are covered by the D55/D56 tests above
  to the extent the existing quote-revision model exposes them, but a
  from-scratch audit of every interaction with Phase 1-3's `liveVersionId`
  pointer was not performed — flagging rather than silently asserting full
  coverage.

## Phase 5 (#1231) — the UI: one switcher, one panel, one strip

Phase 5 wires Phases 1-4's backend into the actual project-detail page. It
reads from the REAL `projectVersions` table via a new browser-facing read
module, `convex/versionsRead.ts` (`listForProject` — the summary list the
header pill and Versions panel both subscribe to; `getVersion` — a single
version's PLAN FIELDS for the composed object below), and writes through
the existing `convex/versions.ts` verb set (`createNative`/`makeLiveNative`/
`setLabelNative`/`deleteNative`, Phase 3) via a rewritten
`src/hooks/use-project-version-writes.ts`.

### The composed object (D32) — real now, not just the Phase 0 spike

`src/lib/project-version-compose.ts`'s `composeProjectWithVersion(project,
viewingPlanFields)` shallow-merges the viewed version's PLAN FIELDS bag
(`versionsRead.getVersion`) onto the live project. `src/app/(app)/
projects/[id]/page.tsx` computes this ONCE, right after the project loads,
via a new standalone hook `useProjectVersionState` (`project-version-
context.tsx`, split out of the context Provider so page.tsx can call it
BEFORE the provider's own JSX) — then feeds the composed object to
`getProjectWindowDates`, the Notes tab, and the Labour tab's window-date
props, unmodified, exactly as the Phase 0 spike predicted. `ProjectVersion
Provider` itself is now a thin context wrapper that just takes this
precomputed `value`.

**Known, documented limit**: only the plan-field SCALARS are composed.
Resolved relations (the client's name, the location object) still come from
the LIVE project's own `projectDetail.bundle` join, so they can lag a
non-live version's own `clientId`/`locationId` if that version was created
under a different client/location. Fully resolving version-scoped relations
is follow-up work, flagged in `composeProjectWithVersion`'s own comment, not
silently assumed away.

### VersionStrip — three states, one query

> **UX Phase 7 (2026-11, spec §6b, D92) superseded this and the header pill
> below.**
> - State 2 (viewing a non-live version: Make vN live, Back to live, the drift
>   line → Compare) is now the job header's one quiet strip,
>   `src/components/projects/job-version-strip.tsx`.
> - State 3 (live + locked) is now the header's lock glyph, whose menu holds
>   `Unlock pricing`. Its toast Undo is `undoUnlockPricingNative`, which reverses
>   exactly that unlock or refuses.
> - The `v4 · Live ▾` pill is gone. Its menu (switch · New version from vN ·
>   Compare · Manage versions… `V`) is the header ⋯'s `Version ▸` submenu,
>   built by `src/lib/row-actions/job-version-menu.ts` and
>   `use-version-menu-item.ts`.
> - `V` and the Versions panel are hosted by the job page and
>   `job-header.tsx`. Phase 8 (D19) moves them to a Versions tab.
>
> `version-strip.tsx` is deleted; `version-switcher.tsx` is unmounted (Phase 8
> deletes it). The history below is kept as written.

`src/components/projects/version-strip.tsx` replaced `ProjectLockStrip` +
`VersionReadOnlyBar` (both deleted) with one component:

1. **Absent** — live, unlocked, nothing to say.
2. **Viewing a non-live version** — info strip, "Make vN live" + "Back to
   live". Takes priority over state 3: `pricingLocked` describes the LIVE
   version's money fields only, and says nothing about what's on screen.
3. **Live, pricing locked** — the single lock state left post-#1230, with
   the one-click "Unlock pricing" action (`unlockPricingNative`, called
   directly via `useMutation` — confirmed by inspecting `use-project-lock.ts`'s
   existing pattern, NOT through the HTTP API dispatcher, so no `confirm`
   plumbing was needed for this UI action).

The mockup's states D (drift: "this job no longer matches the sent quote")
and E ("pricing unlocked by a person, re-lock") are a **deliberate
deferral** — not built into the strip this phase. The underlying drift
SIGNAL still exists (inlined into `project-quote-rail.tsx`'s
`InlineQuoteDrift` and `overview/quote-card.tsx`'s own copy, both replacing
the deleted shared `QuoteDriftIndicator` — same `diffSnapshotEntries`/
`summarizeDrift`/`describeDrift` pipeline, R-3.1), just not folded into
`VersionStrip` yet.

### Header pill + Versions panel — the two verb surfaces

`version-switcher.tsx` (rewritten) is the `v4 · Live ▾` header pill: lists
every version, "New version", a disabled "Compare" stub (§5's principle 6 —
tracked separately as #1232, not built), and "Manage versions…" (also bound
to the `V` keyboard shortcut, disabled while typing or another dialog/menu
is open, DESIGN.md §4). `versions-panel.tsx` (new, a Radix `Sheet`) is the
ONLY place a version is created, renamed, made live or deleted — switching
also lives there as a convenience, not a duplicate authority. Both consume
`ProjectVersionSummary`/`useProjectVersion()` from the rewritten
`project-version-context.tsx`.

`finance/make-live-dialog.tsx` (new) replaces `PromoteVersionDialog`: states
what changes before it runs (design §5.5), then lists `makeLiveNative`'s
`conflicts: string[]` after a successful flip — never blocks on them (§4.4/
D6). Opened from the strip, the pill's row actions, and the panel — one
dialog, three entry points, same as the old `PromoteVersionDialog`'s reuse
pattern.

### The Equipment tab — read-side is real; write-side has a discovered gap

`EquipmentTab` now takes `versionId` (threaded straight into
`useNativeEquipmentTab` → `equipmentTab.bundle`'s own already-version-aware
arg, Phase 2/#1228) and `addDisabledReason`. Viewing a non-live version
therefore renders that version's REAL rows through the REAL component — not
a projection — with `EquipmentAddMenuTrigger` (`equipment-add-menu-trigger.tsx`,
split out of `equipment-tab.tsx` for independent testability) greyed and
tooltipped instead of hidden (D15).

**Important discovery, not in the Phase 1-4 writeup**: every CREATE mutation
this tab calls (`lineItemWrites.addNative` and its siblings in
`projectGroupsWrites.ts`/`projectCategoriesWrites.ts`/
`projectServicesWrites.ts` — 13 call sites) stamps
`versionId: requireLiveVersionId(project)` **unconditionally** — Phase 2 made
every READ version-aware but never extended the WRITE side with a target-
version argument. EXISTING-row edits (price/qty/notes, delete, reorder) are
unaffected — they operate on an already-versioned row's own `id`, so they
correctly land wherever that row already lives, live or not. Only NEW
inserts are at risk of silently landing on the wrong (live) version. Rather
than ship an "Add" menu that would silently misfile new lines, Phase 5
GREYS the Add trigger while viewing a non-live version (`addDisabledReason`)
— a narrower version of principle 3's "same add menu" ideal, chosen for
correctness over completeness. **Closed post-Phase 5 — see "#1221 follow-up —
closing the Equipment write-side gap" below.**

### Labour and Finance tabs — scoped out of version-awareness this phase

Neither tab was threaded with `versionId` this phase (the mockups' one
worked read-path example is Equipment; `projectServices.listByProject` is
ALSO already version-aware server-side per Phase 2, so wiring
`ServicesPanel` is a smaller lift than Equipment's data-reconstruction path
— left for a follow-up, not attempted here for time). Both render their
LIVE data regardless of `?v=`, now flagged with a `VersionNotTrackedNote`
(the same "Tasks/Files aren't versioned" component Tasks/Files already
used) rather than silently showing stale-looking figures with no
indication. The Notes tab, by contrast, IS fully version-aware for free —
`crewNotes`/`internalNotes`/`clientNotes` are PLAN FIELDS, so the composed
object already carries the viewed version's own text; it renders read-only
while viewing non-live (notes writes patch the live `projects` row only,
same gap class as the Equipment "Add" issue above).

### Deleted, verified gone

`project-version-projection.ts`, `convex/projectVersionsEquipment.ts` (+
test), `version-projected-equipment.tsx`, `version-projected-labour.tsx`,
`version-projected-finance.tsx`, `version-readonly-bar.tsx`,
`quote-drift-indicator.tsx`, `reprice-from-revision-dialog.tsx`,
`promote-version-dialog.tsx` (+ its smoke test), `delete-version-dialog.tsx`,
`project-lock-strip.tsx`. `use-justified-mutation.ts`/`justification-
dialog.tsx`/`unlock-session-dialog.tsx`/`unlock-session-banner.tsx` were
already gone (Phase 4). `RecallToEditDialog` never existed under that name
in this codebase — verified absent, not assumed.

Also removed as **newly-orphaned** once the above lost their only callers
(not literally named in the issue's delete list, but dead by construction
once their sole importers were gone — R-3.1/POLICY.md dead-code discipline):
`convex/projectVersionsRead.ts` (+ test — the OLD quote-revision-based
`listVersions` the deleted switcher used), `promote-conflicts-panel.tsx` (+
test), and three throwing stubs in `use-quote-writes.ts`
(`repriceFromRevision`/`deleteDraft`/`deleteVersion` — their only callers,
the deleted dialogs, are gone). `project-quote-rail.tsx` (the OLDER, still-
alive quote-revision program, FEATUREDOCS/70) had its Promote/Reprice/
Delete-draft row actions and drift-indicator import removed (their
underlying mutations were already throwing stubs since Phase 3) — Send/
Accept/Decline/Recall/View/Rename/Delete-recalled are untouched.

### Testing

jsdom smoke tests that actually OPEN each surface (mirroring
`model-roi-tab.smoke.test.tsx`'s TooltipProvider-crash pattern):
`version-strip.smoke.test.tsx` (all 3 states + priority ordering),
`version-switcher.smoke.test.tsx` (opens the menu, lists/switches versions,
New version, disabled Compare, Manage → panel, `V` shortcut incl. the
input-focused/no-op case), `versions-panel.smoke.test.tsx` (opens as a
dialog, row eligibility, rename/delete/make-live including the conflicts
path), `finance/__tests__/make-live-dialog.smoke.test.tsx` (states what
changes, conflicts list, Cancel/Done), `project-version-compose.test.ts`
(pure-function coverage of the overlay/clear semantics).

The Equipment-tab render-parity requirement (convex/
equipmentTabVersionParity.test.ts already proves the DATA is parity) is
covered at the UI level NOT by mounting the full ~2,700-line `EquipmentTab`
(impractical — dnd-kit, seven browser-direct write hooks, several Convex
subscriptions) but by two narrower, honest proofs that together establish
the same thing: `equipment-add-menu-trigger.smoke.test.tsx` (the ONE place
`EquipmentTab` branches on `addDisabledReason` — its two states, isolated)
and `use-native-equipment-tab.test.ts` (a `renderHook` test proving
`versionId` reaches `equipmentTab.bundle`'s own query args, and that the
data path is otherwise IDENTICAL regardless of which version is being
read). Since Phase 5's only other change to `EquipmentTab` is threading
`versionId` straight through with no other conditional, these two tests
together prove the "identical apart from greyed verbs" claim by
construction rather than a brute-force DOM diff.

### E2E (I-20)

`e2e/harness-project-versioning.spec.ts`, three specs, `harness-*` E2E
convention (`E2E_HARNESS=1`, `resetHarnessDb()` per file): (1) switch to a
non-live version, edit an EXISTING line, switch back — the edit is on the
version, live is untouched (deliberately exercises an edit, not a new add,
given the write-side gap above); (2) make live with a warehouse conflict —
lists it, flips anyway, checked-out gear stays on the job; (3) quote from a
non-live version — `.skip()`'d with a comment, blocked on Phase 6 (#1233),
which doesn't exist yet. **Honesty note**: this sandbox has no live Convex
deployment and no way to run the seeded harness — specs 1-2 are written and
believed correct (mirroring `harness-revenue-path.spec.ts`'s/
`harness-create-inventory.spec.ts`'s already-proven register → onboard →
model → asset → project chain) but NOT executed and confirmed green here.

### DESIGN.md conformance

No violations found worth flagging beyond the usual: `VersionStrip`/
`versions-panel.tsx`/`make-live-dialog.tsx` all reuse existing tokens
(`intentStyles`/`intentBorderClass`, `t-overline`/`text-caption`, the
`--r`/`--r-lg` radius scale, hard-offset shadows via existing `Button`/
`Dialog`/`Sheet` primitives) rather than introducing new ad hoc styling: no
new colours, no uppercase text, `SelectValue` isn't used (no `<Select>` in
this surface), every `Tooltip` has its own `TooltipProvider`
(`GatedButton`'s and `EquipmentAddMenuTrigger`'s own, per CLAUDE.md), and no
Base UI popover is nested inside a Radix modal Dialog anywhere here (the
Versions panel is a Radix `Sheet`; the Make-live/Rename/Delete dialogs it
opens are plain Radix `Dialog`s, sibling-stacked, not nested popovers).

## #1221 follow-up — closing the Equipment write-side gap (post-Phase 5)

Extends every CREATE mutation on the five versioned plan tables with an
optional `versionId` arg (additive-only, defaulting to the project's live
version when absent — the exact pattern Phase 2 established for reads) and
re-enables Equipment's "Add" UI on non-live versions accordingly. This was
flagged as the single highest-priority follow-up in Phase 5's own writeup
above; it is now closed.

### `resolveWriteVersionId` — the write-side counterpart to `resolveVersionId`

`convex/lib/versionScope.ts`'s `resolveWriteVersionId(ctx, project,
versionId?)` mirrors `resolveVersionId`'s "optional, default live" shape,
but with one deliberate difference: a supplied `versionId` is **always
validated** against `project` (same org, same project, `contentState:
"ready"`) before being trusted, never just defaulted through like a read
does. A write landing on a foreign project's version is a persisted,
IDOR-shaped bug (the row itself is now wrong, not just one response), so the
asymmetry with the read-side helper is intentional, not an oversight.

### The 13 call sites, plus one discovered along the way

All 13 CREATE call sites named in Phase 5's gap note now take `versionId`:
`categorySlotsWrites.createCategoryAndPlaceGroup`,
`projectCategoriesWrites.createCategoryNative`,
`projectGroupsWrites.createGroupNative`,
`projectLineItems.createKitLineItemCore` (shared by `lineItemWrites.ts`'s
`addKitNative` and `groupTemplatesWrites.applyNative`'s kit expansion),
`lineItemWrites.addCustomNative`/`addNative`/`addKitNative`/
`addLineItemSmartNative`, and `projectServicesWrites.createServiceNative`/
`generateServicesNative`/`convertLineItemToServiceNative`.

**`groupTemplatesWrites.applyNative`** (apply a group template — the
Equipment tab's "Add group" → pick-a-template flow) was not named in the
original 13 but is reachable from the exact same "Add" menu Phase 5 gated,
so it gets the identical treatment: an optional `versionId`, validated the
same way, threaded to both the group it creates and every model/kit line it
expands. Left unwired without this, re-enabling "Add" would have silently
misfiled a template-created group onto live while viewing a non-live
version — the same bug class Phase 5 was built to prevent, just one layer
deeper.

**Accessory children were a second, adjacent bug**: `convex/lib/fulfillment.ts`'s
`expandAccessoryChildLines`/`expandAccessoriesForAsset`/the reconcile path
inserted accessory child lines with NO `versionId` at all (not even live) —
an oversight in the original insert-side stamping Phase 2 added, invisible
until Phase 2's own `by_versionId`-family reads made an unstamped row
match nothing. Every accessory child now inherits its PARENT line's already-
resolved `versionId` — never re-derives "live" independently, since a
parent that lands on a non-live version must keep its children there too.

### Pricing-lock interaction — unchanged principle, one added parameter

`convex/lib/projectLocks.ts`'s `defaultsToZeroOnInsert` now takes an
optional `targetVersionId`, checked via `isLiveVersionRow`. The Phase 4
invariant is unchanged — `pricingLocked` gates the LIVE version's money
writes only — this just makes that check explicit for a CREATE that can now
target something other than live: an insert aimed at a non-live version
keeps its real price regardless of the live version's lock state; an insert
that omits `versionId` (still resolving to live) keeps the exact pre-#1221
gated behaviour.

### UI re-enablement

`EquipmentTabProps.addDisabledReason` is no longer set by
`src/app/(app)/projects/[id]/page.tsx` — the prop itself stays (for a
FUTURE disable reason, e.g. a permission gate) but nothing passes a version-
related one anymore. `EquipmentTab`'s own `versionId` prop is threaded
through `UnifiedAddDialog` → `EquipmentAddForm`/`KitAddForm`/
`CustomItemAddForm` (own-stock/kit/custom-item), and directly to
`categoryWrites.create`/`groupWrites.create`/`templateWrites.applyTemplate`
for category/group/template-group creation.

Two kinds inside `UnifiedAddDialog` are deliberately left out, both
documented in that file's own header comment:

- **Sub-hire** creates rows in `subHireGroups`/`subHireOrders`/`subHireItems`
  — tables this whole program never touched (no `versionId` column, no
  live/non-live distinction). Enabling "Add → Sub-hire" while viewing a
  non-live version isn't a new gap; it's the same "not version-aware"
  bucket Labour/Tasks/Files already sit in, so the tab stays reachable with
  no special-casing.
- **Sale** (`saleMode: "FROM_RENTAL_STOCK"`) immediately mutates REAL stock
  on add (`sellSerializedAssetForSale`, `convex/lineItemWrites.ts`) — a
  physical, right-now side effect, not a plan entry, and `addLineItemSmartNative`
  runs that stock effect unconditionally regardless of the line's own
  target version (a pre-existing gap in the versioning program, not
  introduced here — flagged rather than silently left). Selling stock
  "into" a non-live version would execute that real disposal against a
  plan that isn't the one currently governing the job, so the Sale tab
  stays **disabled** while viewing a non-live version (mirrors the "reality
  only ever lives on the live version" invariant `versions.ts`'s
  `makeLiveNative` step 3 documents) rather than being wired through.
  Closing this for real means gating `applySaleStockOnAdd` itself to the
  live version — left as a follow-up, not attempted here.

Labour was checked against the same "siblings problem" and found not to
have one: `ServicesPanel` was never made version-aware on the READ side
this program (still LIVE-only, `VersionNotTrackedNote`), so there is no
"viewing a non-live version's services" state whose Add could be silently
wrong — wiring Labour's writes is bundled with wiring its reads, both still
open in "What's next" below.

### Not touched, and why

`categorySlotsWrites.createCategoryAndPlaceGroup` (the "Move existing group
to new category" dialogs) got the same optional `versionId` arg for API
completeness, but no UI thread this pass — same as when Phase 5's own
diff first introduced the arg. This is safe, not silently risky: the
mutation validates the moved group's own `versionId` against the resolved
target before writing, so an un-wired caller (defaulting to live) against a
group that actually lives on a non-live version fails LOUDLY with "Project
group does not belong to the target version" rather than silently
misfiling — a broken feature on non-live, not a data-integrity bug.
Left for a follow-up alongside Labour/Finance.

### Testing

Per-mutation: defaults-to-live, targets-a-named-version (sortOrder/siblings
scoped to that version, not live's), cross-tenant rejection, cross-project
rejection, and — where a lock exists to interact with — the lock case
(`convex/lineItemWrites.test.ts`, `convex/projectGroupsWrites.test.ts`,
`convex/projectCategoriesWrites.test.ts`, `convex/projectServicesWrites.test.ts`,
`convex/categorySlotsWrites.test.ts`, `convex/groupTemplatesWrites.test.ts`).
UI: `src/hooks/__tests__/use-line-item-writes.test.ts` (hook-level proof
`add`/`addCustom`/`addKit` thread `versionId` to their mutations unchanged)
and `src/components/projects/__tests__/unified-add-dialog.smoke.test.tsx`
(the segmented switcher's Sale-disabled-while-non-live state, the stale-kind
fallback, and Sub-hire staying reachable) — mirroring
`equipment-add-menu-trigger.smoke.test.tsx`'s established pattern of mocking
out the heavy form bodies to isolate the one thing that changed, rather than
mounting `UnifiedAddDialog`'s full dependency graph.

## Phase 6 (#1233) — quotes from any version: the payoff of the whole program

Phase 6 is the actual product workflow #1221 exists for: quote a client two
options, let them pick. Everything through Phase 5 lets you build alternate
equipment/pricing options as real `projectVersions` rows; Phase 6 is what
lets you send more than one of them to the client at once. **#1221 is now
feature-complete for that core workflow** — Compare (#1232) and the
cleanup/optional-line-items follow-ups (#1234/#1235) remain, but the
"quote two options, client picks" loop itself works end to end on the
backend + document pipeline.

### The bridge: `quotes.versionId`

Before this phase, `quotesWrites.ts`'s five verbs (`sendNative`/
`recallNative`/`newVersionNative`/`markAcceptedNative`/`markDeclinedNative`)
were entirely the OLDER `projects.revision`/`liveRevision` program
(FEATUREDOCS/70) — a `quotes` row's `version` field was a plain number keyed
to that counter, with **no relationship at all** to the REAL `projectVersions`
table Phases 1-5 built. Phase 6 adds `quotes.versionId?: string` (a
`projectVersions.id` FK, `by_projectId_versionId` index) — stamped on EVERY
send going forward (new row or reused-on-resend), absent on every pre-#1233
row. The two numbering schemes stay independent (`quotes.version`, the old
per-project revision counter, is still what prints as "v2" in `quoteLabel`;
`projectVersions.number` is a completely separate allocator) — `versionId` is
the ONLY thing that ties a `quotes` row to a specific `projectVersions` row.

### `sendNative({ versionId })` — any version, addressed two ways

`prepareSend` (`convex/quotesWrites.ts`) branches on whether the resolved
target (`resolveWriteVersionId`, Phase 2's write-side helper, validated
against the project) IS the live version:

- **Live target** — byte-identical to pre-Phase-6 behaviour: addressed by
  `findQuoteAtRevision(projectLiveRevision(project))`, the OLD lineage. A
  pre-#1233 row found this way gets `versionId` backfilled on this send.
- **Non-live target** — addressed by `findQuoteForVersion(versionId)`
  instead (no revision-number lineage exists for a version that was never
  live). A first-ever send for it allocates a FRESH number off the SAME
  `projects.revision` allocator `newVersionNative` uses ("the highest number
  ever handed out") — and explicitly **pins `liveRevision`** at its current
  resolved value before bumping `revision`, so the shared allocator advancing
  for a non-live reason can never shift what the LIVE branch's own next
  first-ever send resolves "the live revision" to (a real collision, caught
  by `quotesWrites.test.ts`'s D55 test — see that test's own comment for the
  failure mode this pin prevents).

**D19 — no cross-version supersede.** `supersedeLiveQuotes` now takes
`targetVersionId` and only supersedes an OTHER quote row that targets the
SAME version (`other.versionId === targetVersionId`, with a documented
revision-number fallback for pre-#1233 rows targeting live — see
`quoteState.ts`'s `quoteTargetsLiveVersion`). Sending version B's quote never
touches version A's — that's what makes "quote two options" possible. The
one supersede-on-send case Phase 6 KEEPS is the OLDER, same-live-version
revision lineage (`newVersionNative`, unchanged): v1 SENT, "new version"
opens v2 DRAFT, sending v2 still supersedes v1 — same version, newer
document, not a cross-version case.

**D55/D56 — `pricingLocked` keys off the VERSION, not the revision number.**
`sendNative` raises the lock only when `isLive` (the resolved target equals
`project.liveVersionId`); `recallNative` clears it only when
`quoteTargetsLiveVersion(quote, project)`. Both generalize the pre-#1233
revision-number check rather than replacing it outright — a pre-#1233 row
with no `versionId` stamped falls back to `quote.version ===
projectLiveRevision(project)`, so an already-passing test exercising the
OLDER, now-dead `promoteRevisionNative`'s decoupled-`liveRevision` scenario
keeps its exact original meaning (see `quotesWrites.test.ts`'s two D56
tests — one for a REAL Phase-6 make-live flip, one for the legacy fallback).

**Re-send reuses the row** — unchanged (#1027's existing recall→resend
shape): `recallNative` clears `pdfFileId` (pushed onto
`recalledPdfFileIds`) and flips the row back to `DRAFT`; the next
`sendNative` for the SAME `versionId` finds that row via `findQuoteForVersion`
and patches it, never inserting a second one.

### D20 — accept = make live

`markAcceptedNative` (`convex/quotesWrites.ts`) now:

1. Resolves the quote's target version (`quote.versionId ?? live`, same
   backward-compat default as everywhere else).
2. If that version ISN'T live: composes `performMakeLive`
   (`convex/lib/makeLiveCore.ts`) — the pointer-flip steps 2-6
   `versions.makeLiveNative` runs, extracted so there is exactly ONE
   implementation (R-3.1), not a second copy inside `quotesWrites.ts`.
   `versions.ts`'s own `makeLiveNative` mutation now just does its
   permission check and calls this shared function too.
3. Patches the quote to `ACCEPTED`.
4. Supersedes every OTHER open (`SENT`/`EXPIRED`) quote on the project,
   **across every version** — the one place Phase 6 DOES want a
   cross-version supersede (D19's "no cross-version supersede" is about
   SEND; accepting is the decision between the options that were quoted).
   Enforces "at most one `ACCEPTED` per project, ever."

**Confirmation-gate reasoning (flagged per this phase's own instructions):**
`markAcceptedNative` was already `danger: "high"` before this phase, so the
API dispatcher already requires `confirm: true` on every call reaching it.
Composing `performMakeLive` (itself `danger: "high"` as the standalone
`makeLiveNative` operation) inside an ALREADY-gated `danger: "high"` call
does not get a second confirmation layer — the one human confirmation on
accept covers both effects, which happen atomically in the same transaction.
No new `agentOps` entry was added for the composition itself; the reasoning
is documented inline at the call site in `quotesWrites.ts`.

### Money correctness: a version-aware snapshot, not the live project's

Two real correctness fixes, not just plumbing, both proven against
`recalcSplit.differential.test.ts`'s proof that `loadTotalsBundle`/
`computeTotals` are byte-identical to what `recalcProjectTotals` persists
for the LIVE case (so neither of these changes anything for existing
live-version sends):

- **`convex/lib/versionScope.ts`'s new `resolveEffectiveProjectForVersion`**
  overlays a NON-live target's own PLAN FIELDS (discountPercent/taxRate/
  clientId/…) onto the `project` object `loadTotalsBundle` and
  `buildFinanceLines` (`convex/lib/financeSnapshot.ts`, now `versionId`-aware)
  read from — a no-op when the target IS live. Before this, a non-live
  version's totals/discount line silently used the LIVE version's discount
  and tax rate, which is wrong the moment the two versions' terms differ
  (exactly the "quote a Budget PA option at a different discount" scenario
  this whole feature exists for).
- **`quotesWrites.ts`'s `buildQuoteSnapshot`** now computes the frozen
  snapshot via `loadTotalsBundle`/`computeTotals` (targeted at the send's
  resolved version) instead of reading `project.subtotal`/`total`/etc
  directly — those fields describe the LIVE version ONLY
  (`recalc.ts`'s file header). Value-neutral for a live send (proven
  byte-identical), the correctness fix for non-live.

### The PDF: a quote renders its OWN targeted version, not always live

`generateQuoteArtifact` (`src/server/finance-documents.ts`) now passes
`quoteId` to `generatePdf`, mirroring `invoiceId`'s existing pattern 1:1.
`financeArtifacts.quoteArtifactContext` returns the quote's own `versionId`
plus its frozen money snapshot (subtotal/discountPercent/discountAmount/
taxAmount/total). `build-document-data.ts`, when `quoteId` is set:

- Threads `versionId` through `buildDocumentLineItemData` into the THREE
  already-version-aware `listByProject` Convex reads (Phase 2, #1228) — a
  non-live version's quote renders THAT version's own equipment/groups/
  categories.
- Overlays the target version's own PLAN FIELDS (dates/client/location/
  discount/tax) onto the Prisma-mapped project scalars via
  `versionsRead.getVersion` + `composeProjectWithVersion` — converting the
  Convex-shaped epoch-ms date fields to the `Date`-shaped ones this
  Prisma-mapped pipeline expects (`toDocumentShapedPlanFields`; composing
  the raw numbers directly would silently hand a `number` where every
  downstream `formatDate`/`getProjectWindow` call expects a `Date`).
- Uses the quote's own frozen `subtotal`/`discountPercent`/`discountAmount`/
  `taxAmount`/`total` for the totals block instead of live project state —
  the SAME "this specific document's money, not the live project's" pattern
  `invoiceId` already established, now also true for the LIVE-version case
  (a strict hardening: immune to any drift between send and render, not just
  correct for non-live).

**Known, documented gap:** the rendered quote's Services/Labour section
still reads `getProjectServicesByOrg` (project-scoped only, not
version-scoped) — consistent with Labour never having been threaded onto
`versionId` anywhere in this program (Phase 5's own gap, still open). A
quote for a non-live version therefore shows that version's own
equipment/groups/categories correctly, but the LIVE project's services if
it has any priced ones. Closing it is bundled with the "wire Labour"
follow-up below, not attempted here.

**#987 finance-document invariants — verified, not just asserted.** Every
existing "render once, never regenerate" guarantee (never overwrite
`pdfFileId`, dates from the row never `now`, no live-render path for
`type=quote`) is UNCHANGED by this phase — `quoteId` only changes WHICH
version's content a first render draws from, never whether/when a render
happens. `src/server/finance-documents-norerender.test.ts` (new) is the
explicit negative proof the phase's acceptance criteria called for: a
grep-based sweep asserting `generatePdf`'s non-test call sites are EXACTLY
the reviewed set (the one attach-once artifact path + the two preview-only
routes), plus a read of the quote download route's own source proving it
never imports a render function at all — only `streamStoredArtifact`.

### Drift detection — surfaced on `VersionStrip`, Compare-mode deferred

`convex/versionsRead.ts`'s new `quoteDriftForVersion` query compares a
version's SENT (or EXPIRED/ACCEPTED) quote's frozen `snapshot.total` against
that version's CURRENT live-computed total (`loadTotalsBundle`/
`computeTotals`, the same version-aware path used above — R-3.1, no second
totals computation). `VersionStrip`'s non-live state now appends a plain
text line when it's non-zero: *"Quote total has moved +$1,240 since
RVLT-2026-0087 v3 was sent."*

This is the DETECTION half only, deliberately narrow — NOT the line-item
Compare-mode diff (#1232, a separate, not-yet-built phase). It is also a
DIFFERENT mechanism from `overview/quote-card.tsx`'s/`project-quote-rail.tsx`'s
existing `InlineQuoteDrift` (`diffSnapshotEntries`/`summarizeDrift`,
`src/lib/quote-drift.ts`), which is the LIVE version's own line-item diff
against its `projectSnapshots` capture (LIVE-ONLY by construction — that
mechanism was never extended to a non-live version, and isn't here either).
The drift text has **no click target** — Compare mode doesn't exist, so
nothing here links to it (the header pill's own disabled "Compare" stub,
Phase 5, is untouched).

### The version × quote state machine diagram

Documented as an ASCII comment block at the top of `convex/versions.ts`
(replacing/supplementing the older, still-valid revision-number-only diagram
at the top of `quotesWrites.ts`) — the two compose via `quotes.versionId`.

### What's deferred (honest gap, not silently swept under the rug)

- ~~**No UI to CHOOSE a version when sending.**~~ **Closed — see "#1221
  follow-up — the version-aware Send quote UI" below.**
- **Accepting a non-live quote's `conflicts`/`unplannedLineItemIds`** (from
  the composed `performMakeLive`) are returned by `markAcceptedNative` but
  have no UI surface of their own yet — `finance/make-live-dialog.tsx`
  renders this same list for the EXPLICIT make-live flow; wiring the accept
  flow's own toast/dialog to show it too is left for a further follow-up
  (NOT closed by "#1221 follow-up — the version-aware Send quote UI" below,
  which only touches the SEND trigger).
- Services/Labour in the quote PDF (see above) — bundled with the existing
  "wire Labour onto `versionId`" follow-up, not new to this phase.

## #1221 follow-up — the version-aware Send quote UI (post-Phase 6)

Closes Phase 6's own top deferred item above: `project-quote-rail.tsx` (the
Finance tab) can now send a quote FROM a non-live version, not just the live
one, and never hides a second version's SENT quote. This is UI-only —
`sendNative({ versionId })`, `buildQuoteSnapshot`, and the react-pdf render
path were already correct from Phase 6; nothing on the write/render side
changed here (#987's invariants stay exactly as documented above — no new
render path was added, see below).

### `versionContext` — an explicit prop, not a second `useProjectVersion()` call site

`ProjectQuoteRail` stays context-FREE: it takes an optional `versionContext:
{ versions: {id,number,label}[]; viewing: {id,number,label} | null }` prop
instead of calling `useProjectVersion()` itself. `ProjectFinancePanel` (the
Finance tab's own wrapper, always rendered under `ProjectVersionProvider`) is
the ONE caller that builds one, from the exact same `versions`/
`isViewingVersion`/`viewingVersion` fields `VersionStrip`/the header pill
already subscribe to (R-3.1 — no new query). The Overview tab's `QuoteMoneyLine`/
`QuoteManagerDialog` (`overview/quote-card.tsx`, `finance/quote-manager-dialog.tsx`)
deliberately do NOT pass it — Overview stays live-only (this doc's Phase 5
section), so `versionContext` omitted is byte-identical to every pre-follow-up
caller, verified by the existing `quote-manager-dialog.smoke.test.tsx` and
`send-quote-dialog.smoke.test.tsx` staying green untouched.

### The header verb — version-labelled, never the quote-revision counter

While viewing a non-live version, the header offers **"Send v{N}'s quote"**
— `{N}` is the PROJECT version's own number (`versionContext.viewing.number`),
never the quote-revision "v{N}" the live branch prints (`quotes.version`, the
OLDER per-project allocator `newVersionNative` still owns) — the two are
genuinely different counters (see Phase 6's own "two numbering schemes" note
above), and this label exists specifically so a user is never looking at one
number while the system means the other. The button is withheld once the
viewed version already has a non-draft quote (SENT/ACCEPTED/DECLINED/
SUPERSEDED/EXPIRED) — mirroring `assertSendTargetIsWritable` server-side
exactly, so the UI never offers a click `sendNative` would reject with
`QUOTE_ALREADY_SENT`. There's no "Create next revision" equivalent for a
non-live version (unlike the live branch's "Create quote v{revision+1}") —
opening another option entirely is a Versions-panel verb ("New version"), not
a per-send action here.

`SendQuoteDialog` takes the matching optional `targetVersion` prop, threaded
straight to `useQuoteWrites().send()`'s existing `versionId` argument
(already wired in Phase 6). Its copy branches on `targetVersion`:

- Title/description: "Send v{N}'s quote" / "this does not lock v{N} for
  editing" — the send DOES capture a frozen snapshot into the document
  (identical mechanism to a live send), but a non-live target never raises
  `pricingLocked` (D55 — only a LIVE send does), so the dialog doesn't claim
  it does.
- Post-send handover: "v{N}'s quote sent" / "v{N} stays fully editable —
  send again anytime", never "Pricing is now locked at v{N}".

### The two things this follow-up deliberately did NOT build

1. **No pre-send pricing preview for a non-live target.** The dialog's
   "Summary" panel (subtotal/tax/total) and its "Preview draft" link both
   come from `subtotal`/`taxAmount`/`total` props and
   `/api/documents/[projectId]?preview=1` — both are the LIVE project's own
   figures (Labour/Finance were never made version-aware, this doc's Phase
   5/6 sections), and the preview route has no `versionId` arg at all (only
   `quoteId`, which needs an already-sent row to exist). Showing either while
   targeting a DIFFERENT version would print a wrong number under a
   "preview"/"summary" label. Rather than build a new version-aware preview
   render path — which CLAUDE.md's finance-document rules (#987) forbid
   adding casually — both are replaced with a plain text note for a non-live
   target, and the actual SENT document (computed correctly server-side from
   the target version's own line items, Phase 6) is what a user checks by
   downloading it. Closing this for real means either extending the preview
   route with a `versionId` arg (a genuinely new, reviewable surface) or
   making Finance-tab money figures version-aware generally — left as a
   follow-up, not attempted here.
2. **No dedicated UI for the accept-a-non-live-quote conflicts list.** Still
   open, per Phase 6's own "What's deferred" note above (unchanged by this
   follow-up).

### Testing

jsdom smoke tests that actually RENDER and OPEN the dialog (mirroring
`model-roi-tab.smoke.test.tsx`'s pattern per CLAUDE.md), covering both the
live-viewed and non-live-viewed cases:
`src/components/projects/__tests__/project-quote-rail-versioning.smoke.test.tsx`
(`versionContext` omitted / `viewing: null` behave identically to
pre-follow-up; the non-live "Send v{N}'s quote" trigger, its
already-non-draft-quote withholding, and the recalled-draft-still-offers-Send
case; the multiple-simultaneously-SENT-quotes banner + per-row "for project
version N" tag, and their absence in the common single-version case) and
`send-quote-dialog.smoke.test.tsx`'s new `targetVersion` describe block (the
version-labelled title, the absent preview link, the absent Summary panel,
`versionId` threaded to `send()`, and the handover copy never claiming a
lock). All pre-existing tests on these files/embed sites (`quote-manager-dialog.smoke.test.tsx`,
`send-quote-dialog.smoke.test.tsx`'s original suite, `quote-row-actions.test.ts`)
stayed green untouched. `pnpm test` (full suite, 530 files / 6353 tests) and
`pnpm exec tsc --noEmit` both pass; `git stash` diffs against this branch's
own HEAD confirm this follow-up adds ZERO new `complexity`/`knip` ratchet
violations (both ratchets already fail by exactly 1 at this branch's HEAD,
before this follow-up's own changes — a pre-existing drift between the
committed `.complexity-ratchet-baseline`/`.knip-baseline` files and the
actual repo state, not something this follow-up introduced or attempted to
fix here).

E2E spec 3 (`e2e/harness-project-versioning.spec.ts`) is un-skipped: assign a
client via the edit page's quick-create-client flow, create a new version,
send its quote through the trigger above, confirm SENT + the version tag,
then confirm the live version's pricing stays unlocked after switching back.
Same honesty note as specs 1-2 (this doc's Phase 5 section) — written and
believed correct against the real component source, not executed against a
live Convex deployment in this sandbox.

## Phase 5b (#1232, parent #1221, design §5.1 D46-D53) — Compare mode: the money bridge

Phase 5b answers the question a PM actually has, not "which cells differ" but
**"why is this version $2,880 more, and can I defend that to the client?"**
(the tracking issue's own framing). It's the last spec'd, ready-to-build
phase in the program — Phase 7 is post-prod cleanup, Phase 8 needs its own
design doc.

### The pure module — `convex/lib/versionCompare.ts`

The row-alignment (D50, by `lineageId`) and money-bridge (D48) logic is one
UI-free, server-only module, built and tested BEFORE any UI existed:

- **`classifyCompareRows(bundleA, bundleB)`** — matches groups/lines/services
  across two `TotalsBundle`s (Phase 2's `loadTotalsBundle`/`computeTotals`
  split, D59 — R-3.1, no second totals read) by `lineageId` (falling back to
  a row's own `id`, the Phase 1 backfill convention). Five states: a row
  present only in A is `removed`, only in B is `added`, present in both with
  a DIFFERENT `categoryId`/`groupId` is `moved` (regardless of whether it
  ALSO repriced — `alsoRepriced` is informational, the row is still ONE
  `CompareRow`), present in both with any other field differing is
  `changed`, otherwise `unchanged`. Line items are narrowed to
  `isComparableLine` first (excludes kit/accessory children, optional and
  cancelled lines — none of them can independently move `computeTotals`'s
  `total` on their own, see the module's own comment; a documented,
  deliberate scope limit for the ROW TABLE, not for the bridge's exactness,
  which the reconciliation step below proves independently of this
  narrowing).
- **`buildMoneyBridge(bundleA, bundleB, rows)`** — D48's segments, built by
  **incremental substitution**: start from bundle A, walk the classified
  changes in deterministic buckets (grouped by state + category, D49), swap
  A's rows for B's after each bucket and re-run `computeTotals`, recording
  the delta as that bucket's segment amount; then walk the two MONEY plan
  fields that actually feed `total` (`discountPercent`, `taxRate`, plus a
  client/`taxExempt` swap) the same way — this is what gives a rental-window/
  discount-only change (no row changes at all) its own first-class segment
  (D48's explicit "the first draft had nowhere to put that" requirement).
  Because this is a telescoping sum over real `computeTotals` calls, `sum
  (segments) === totalB - totalA` holds **by construction**, not by a second
  hand-derived formula duplicating `computeTotals`'s group-bundle-price/tax-
  contribution rules (R-3.1) — zero risk of the bridge and the totals ever
  disagreeing. A defensive `unexplained` catch-up segment closes any residual
  gap if classification ever misses a `computeTotals`-relevant field; every
  fixture in `versionCompare.test.ts` asserts it's never produced.
- **`assertBridgeIntegrity(bridge)`** — the two hard invariants, mechanically
  checked: (1) `sum(segments) === totalB - totalA` to the cent, (2) every
  segment's `rowKeys` is non-empty (an `unexplained` segment's empty
  `rowKeys` is what makes it FAIL this check by design, rather than silently
  padding the total). Runs inside `versionsRead.compareVersions` itself, not
  just in tests — a real classification gap fails the read loudly.

`convex/lib/versionCompare.test.ts` proves: all 5 row states; a
plan-field-ONLY fixture (discount% change, zero row diffs) still bridges
exactly; a row that moved category AND repriced contributes to the bridge
**exactly once** (asserted directly: exactly one segment's `rowKeys`
includes it); and `assertBridgeIntegrity` catches a hand-built broken
fixture (a segment with empty `rowKeys`, and a segment sum that doesn't
match `totalB - totalA`).

### `versionsRead.compareVersions` — the one new Convex read, and why it's server-side

Wraps the pure module against real org-checked data. Two side shapes:

- `{ kind: "version", versionId }` — the general case (switcher, drift's
  "side B", a future make-live-dialog reuse).
- `{ kind: "quoteSnapshot", quoteId }` — the drift entry point (D53, below);
  totals-only, `rows: null`.

**Server-side, deliberately** (not client-side from two already-fetched
version bundles): the exactness proof only holds against the SAME
`computeTotals`/`loadTotalsBundle` every other totals path in this codebase
already runs server-side — shipping raw rows to the browser and re-deriving
totals there would be a second, unproven copy of that arithmetic. `total`
also needs org-checked reads (`by_cuid`/`by_versionId` are global indexes,
R-8.4.3) for BOTH versions plus their categories (for row/segment labels) —
work a browser client has no business doing twice. One round trip, one place
the exactness proof lives. Cross-tenant: both `loadVersionSide` (via
`loadTotalsBundle`) and `loadQuoteSnapshotSide` re-check
`organizationId`/`projectId` against the loaded row before trusting it (the
same `by_cuid`-is-global discipline as every other reader in this file).

`pnpm run api:registry && pnpm run api:docs && pnpm run api:mcp` regenerated
and committed (`compareVersions` is agent-reachable, `danger: "low"`,
`mcpTier: 3` — a read, not promoted to a curated/stable MCP tool this
phase).

### Why the drift entry point (D53) is totals-only, not row-level

`VersionStrip`'s drift line (Phase 6) now opens Compare with side A = the
sent quote's frozen `quotes.snapshot` (subtotal/discountAmount/taxAmount/
total only) and side B = the version's current rows. This is DELIBERATELY
**not** reconstructed into a full row-level diff, even though a row-capturing
mechanism (`projectSnapshots`/`projectSnapshotEntries`, captured at
`QUOTE_SENT` via `captureProjectSnapshot`) already exists: that mechanism is
**LIVE-only by construction** (`collectCurrentEntries` reads `liveRows`,
never the SENT quote's actual target version) — Phase 6 made sending a
NON-live version's quote possible, so for a version that wasn't live at send
time, the captured snapshot rows would describe a DIFFERENT version
entirely. A wrong, misleadingly-precise row diff is worse than an honest
"only totals are captured" note, so `compareVersions` renders a single
`snapshotOnly` bridge segment (the whole delta, unattributed) and
`CompareView` shows a plain explanatory note instead of the row table. Real,
reliable row-level drift (matching a SENT quote's actual line items against
current ones) needs its own per-quote row snapshot, not attempted here.

### The UI — `src/components/projects/compare/compare-sheet.tsx` (UX Phase 8, D20)

> **UX Phase 8 supersedes the page mode.** Compare is now a read-only right **sheet** (a 92% bottom sheet
> on a phone) hosted once by `versions/version-overlays.tsx`; `compare-view.tsx` and the page's
> tab-hiding ternary are gone. The pure parts are `compare-model.ts`. **UX fidelity pass (2026-11-30):** the
> row table, the clickable money-bridge bar, the `n`/`p` stepper and the All/Only-changes toggle are gone
> (`compare-rows.tsx`, `compare-bridge.tsx`, `use-compare-stepper.ts` deleted); the body is the §7b.4
> prototype's: both side pickers (a sent quote's snapshot may be side A), a one-line bridge from the read's
> `bridge.totalA/totalB`, then plain Added / Removed / Changed / Services groups (title, detail, signed amount;
> `buildChangeSections` reads `rows`, no second diff), a muted `Packing plan · n lines` row, footer `Totals
> include services`, Make vN live (hands off to the ONE Make-live dialog) and Close.
> `compareVersions` gained `packingPlanLineCount` (`countPlanMoves`, `convex/lib/versionCompare.ts`: lines in both
> versions planned into a different case, cases matched by lineage because they are cloned per version; null for a
> quote-snapshot side; unpriced, so no row or bridge segment). The sheet itself is the one scroll container. The D47 paragraph below
> describes the original page mode (history); "editing suspended" is now true because the sheet is
> read-only and modal.

Originally one React component tree, D46's **one scroll container** (only the row
table's wrapper carried `overflow-y-auto` — the header strip, bridge bar and
controls row were all fixed). Not a pixel-precise waterfall render (the
mockup's absolute-positioned bars) — a horizontal list of clickable segment
cards between two total pills, same substance (every segment traces to
rows/plan-fields, sum is exact, click-to-jump), chosen over the SVG waterfall
for time and to stay on existing DESIGN.md tokens (`intentStyles`/
`intentBorderClass`, no new colours) rather than hand-rolled pixel math.

- **D47** — editing suspended by construction: `CompareView` renders no
  write UI at all (no forms, no add/edit affordances), and `page.tsx`
  renders it INSTEAD OF the tabs/`VersionStrip` block when active (a MODE on
  the page, not a route — `versionState.compare` is page-level React state,
  never `?v=`-driven). Exit is the one "Exit compare" button.
- **D50** — all 5 row states render, including **moved-with-ghost**: a moved
  row renders in its NEW category with a "Moved from X" pill; its OLD
  category gets an italic ghost line ("`<item>` moved to `<category>` —
  counted there, not here") so the reader can see it didn't just vanish.
  `CompareRowView`'s cells only show `old → new` for a field that actually
  differs (D51) via `OldNewCell`.
- **D52** — exactly three controls: the All-rows/Only-changes toggle
  (defaults to "Only changes" above 40 rows), the `‹ n of m ›` stepper bound
  to `n`/`p` (real keyboard FOCUS movement via a `ref` map + `.focus()` +
  `.scrollIntoView()`, not just scroll — the explicit a11y "Done when" item),
  and the compare-target picker (a `<Select>` with explicit `<SelectValue>`
  children per CLAUDE.md, swapping side B between live and any non-live
  version). Per-tab badges and the old→new totals footer are DERIVED from
  the same query response, not separately configured.
- Complexity: the initial draft tripped
  `.complexity-ratchet-baseline` (+9 violations across the new module/query/
  component) — resolved by decomposing every over-budget function into
  small, independently-named helpers (`classifyMatchedPair`/`buildMovedRow`/
  `buildRowSegments`/`buildMoneyFieldSegments`/`buildClientSegment` in the
  pure module; `CompareHeaderStrip`/`MoneyBridgeBar`/`CompareControlsRow`/
  `CompareRowsTable`/`RowLabelCell`/`RowStatePill` in the UI), not by
  raising the baseline — POLICY.md R-3.6's stated preference. Net effect on
  the ratchet: zero new violations.

### Wiring — the switcher, the drift line, make-live (partial)

- **`version-switcher.tsx`** — the header pill's "Compare" menu item is no
  longer the disabled stub Phase 5 left; it opens Compare with side A = live,
  side B = whatever's currently being viewed (or the most recent non-live
  version if viewing live) — the in-Compare target picker (D52) covers
  changing either side afterwards.
- **`version-strip.tsx`** — the drift line (Phase 6, D53) is now a click
  target, `onOpenDriftCompare`, wired from `page.tsx` to
  `openCompare({kind:"quoteSnapshot", quoteId, label}, {kind:"version",
  number})`. Omitting the prop keeps the plain-text behaviour (defensive
  default for any caller not yet updated).
- **Make-live dialog reuse (`finance/make-live-dialog.tsx`) — NOT done this
  phase, flagged rather than silently skipped.** The spec's own
  instructions rank this explicitly LOWER priority than the drift wiring
  above and allow deferring it "if it's risky or would require redesigning
  the dialog beyond what conflicts already show." `MakeLiveDialog` today is
  a small, already-shipped, already-tested surface (a one-sentence "before"
  state, a warehouse-`conflicts: string[]` list "after" — nothing money-
  shaped at all); embedding a live money-bridge preview would mean fetching
  `compareVersions` inside the dialog, a new loading/error state, and a
  materially bigger component for a "nice to have" pre-flip preview — real
  regression risk to a stable surface for a feature this phase's time budget
  didn't allow doing carefully. Left for a follow-up.

### What's deferred, honestly

- **Row-level drift** (side A = a sent quote's actual line items, not just
  its totals) — see "Why the drift entry point is totals-only" above; needs
  a new per-quote row snapshot, not a reuse of the LIVE-only
  `projectSnapshots` mechanism.
- **Make-live dialog reuse** — see above; a real, scoped follow-up, not
  abandoned.
- **A client-facing "variation" PDF export of a Compare** — explicitly OUT
  OF SCOPE per the issue (a new finance-document type, CLAUDE.md's #987
  stored-bytes rule applies in full: rendered once, attached, no
  regeneration, no overwrite — real, separate design work). Logged in
  [`TODOS.md`](../TODOS.md) under "Project Versioning."
- **Per-tab badges / a literal pixel waterfall** — the mockup's visual
  polish, not attempted; the segment-list bridge carries the same substance
  (D48's actual requirement: traceable, exact, clickable).

### Testing

`convex/lib/versionCompare.test.ts` (the pure module, see above),
`convex/versionsRead.compareVersions.test.ts` (integration: version-vs-
version rows+bridge+labels, quoteSnapshot-vs-version totals-only path,
cross-tenant rejection on a foreign `versionId`). UI component tests
(jsdom smoke coverage mirroring `model-roi-tab.smoke.test.tsx`'s pattern)
were not written this phase given the time budget — flagged, not silently
skipped; `CompareView`'s pure sub-logic (`buildCompareGroups`, the
step/focus helpers) is straightforward to unit test in a follow-up, and the
underlying data it renders is already proven correct by the Convex-level
tests above.

## What's next (later phases of #1221 — not built yet)

Wiring `ServicesPanel`/Labour and Finance onto `versionId` on both the read
AND write side (bundled together, per above — now also closes the PDF
Services gap, and would let the version-aware Send dialog show a real
per-version pricing preview instead of its current text note — see that
follow-up's own "deliberately did NOT build" section); gating
`applySaleStockOnAdd` to the live version so Sale can eventually be
re-enabled safely; wiring the "Move existing group to new category"
dialogs' `versionId`; row-level drift and the make-live-dialog bridge reuse
(Phase 5b's own two deferred items, above); surfacing a non-live accept's
conflicts list (Phase 6's own remaining deferred item); folding the
unlocked-by-a-person notice (state E) into `VersionStrip`; migrating the
OLDER switcher's remaining surface (FEATUREDOCS/70) off `projectSnapshots`
onto `projectVersions` entirely (including reconciling `quotes.version`'s
revision-number counter with `projectVersions.number`, the two-numbering-
schemes wart Phase 6 deliberately left in place rather than trying to
unify under time pressure); narrowing `projects.liveVersionId` to required
once the backfill is proven complete in prod; and closing the remaining 32
version-scope-ratchet sites (Phase 2's "What's deferred") with real
join-filtering. See `docs/designs/project-versioning-v2.md` for the full
plan (not yet merged to `main`).

## Quote documents: services and group deletes are version-scoped

Two bugs on a project with a non-live version (found on a v2 draft quote):

- **Services printed twice.** A project holds a COPY of every `projectServices`
  row per version, and the document pipeline read the org-wide `projectServices.list`
  filtered by `projectId` only — so each service came back once per version.
  `buildDocumentData` now reads `getProjectServicesForVersion`
  (`projectServices.listByProject`) for the version the document represents (the
  quote's own, or the previewed `versionId`; the live version when neither is set).
  Never use the org-wide list + a `projectId` filter to render or price one version.
- **A deleted group's items came back on the quote.** `deleteGroupNative` released
  the group's lines by reading the LIVE version's lines, so deleting a group in a
  non-live version left that version's lines with a dangling `groupId`: hidden in
  the equipment tab (no group to nest under) but still billed and still printed
  (as ungrouped items). It now releases the lines of the group's OWN version.
  Lines orphaned BEFORE this fix keep their dangling `groupId` until repaired.

**Repairing already-orphaned lines:** `scripts/convex-repair-orphaned-group-lines.ts`
(`convex/repairOrphanedGroupLines.ts`, SERVICE-only). Dry-run by default — lists every
line whose `groupId` points at a missing group; `--apply` clears `groupId` only (the line
keeps its category and price, so no recalc) and the line reappears as a standalone item.
Idempotent.

## Internal lines across versions
`internal` is a plan field on `projectLineItems`, `projectGroups` and `projectCategories`, so `copyPlanGraph` (new version,
duplicate job, template) carries it; make-live projects it back with the rest. Every Internal write resolves the version via
`resolveWriteVersionId` and reads that version's rows (`loadVersionRows`). The pricing lock applies to LIVE versions only
(FEATUREDOCS/62). Compare (`versionCompare.ts`) takes Internal lines out of the money diff and reports a count,
`internalLineCount`, shown as an `Internal · n lines` row; `versionRowFacts` added/removed are billable-only. A line that becomes
Internal between versions therefore reads as removed from the money rows.
