# Operation finder — beyond the curated tools

Operation names are `<module>.<fn>`. Call them with
`call_operation { operation, args, idempotencyKey, confirm? }` (MCP;
`idempotencyKey` is required for every mutation, omitted for reads) or
`POST /api/v1/ops/<module>.<fn>` (REST). Everything here is
`stability: tracks-app`: **run `describe_operation` before calling** — the
arg lists below are a map, not the contract, and the live schema wins.

Conventions in the tables: `?` = optional; dates are epoch ms; injected args
(`orgId`, `organizationId`, `actor`, `auditId`, `now`, create-shaped `id`)
are omitted because you never send them. Danger: `L`/`M`/`H`; `H` needs
`confirm: true` after a human has seen the summary.

## Projects (jobs)

| Job | Operation | Kind | Scope | Args |
|---|---|---|---|---|
| Full detail incl. line items | `projectDetail.bundle` | read | `project:read` | `projectId` |
| Plain row | `projects.getById` | read | `project:read` | `id` |
| By job number | `projects.getByOrgAndNumber` | read | `project:read` | `projectNumber` |
| Paginated / searched list | `projects.listPage` | read | `project:read` | `search?`, `statusIn?[]`, `typeIn?[]`, `page?`, `pageSize?`, `sortBy?`, `sortOrder?` |
| Everything (unpaginated) | `projects.list` | read | `project:read` | — |
| Several by id | `projects.listByIds` | read | `project:read` | `ids[]` |
| Readiness checks (gear / conflicts / crew / services / pricing) | `projectReadiness.forProject` | read | `project:read` | `projectId` |
| Dashboard lists | `dashboardLists.home` / `.upcoming` / `.blocking` / `.pendingCrewOffers` | read | `project:read` | — |
| Create | `projectWrites.createNative` | M | `project:create` | `name`, `clientId?`, `type?`, `status?`, `rentalStartDate?`, `rentalEndDate?`, `projectStartDate?`, `projectEndDate?`, `locationId?`, `projectManagerId?`, `description?`, `tags?[]`, notes fields |
| Edit fields | `projectWrites.updateNative` | M | `project:update` | `id`, `set{…}` (send `null`/`""` in `set` to clear; `clear[]` is synthesised) |
| Edit a notes field only | `projectWrites.updateNotesNative` | L | `project:update` | `id`, `field`, `notes` |
| Change status | `projectWrites.updateStatusNative` | **H** | `project:update` | `id`, `status` — prefer letting automation move it |
| Duplicate | `projectWrites.duplicateNative` | M | `project:create` | `sourceId`, `newId`, `newName`, `newProjectNumber` |
| Archive | `projectWrites.archiveNative` | **H** | `project:update` | `id` |
| Delete | `projectWrites.deleteNative` | **H** | `project:delete` | `id`, `defaultLocationId` — no preset grants delete |

Project types are per org: call `jobTypes.list` for the org's list (`key`, `label`,
`archived`) and pass a `key` as `type`. Built-in keys are `DRY_HIRE, WET_HIRE, INSTALLATION,
TOUR, CORPORATE, THEATRE, FESTIVAL, CONFERENCE, OTHER` (an org may have renamed or removed
them); an org's own types are `custom_<id>`. A key not in the list is `JOB_TYPE_UNKNOWN`; a
removed type can't be given to a job (`JOB_TYPE_REMOVED`) but stays on jobs that have it.

## Line items (gear on a job)

| Job | Operation | Kind | Scope | Args |
|---|---|---|---|---|
| List for a job | `projectLineItems.listByProject` | read | `project:read` | `projectId`, `versionId?` |
| One line | `projectLineItems.getById` | read | `project:read` | `id` |
| Lines using an asset / model | `projectLineItems.listByAssetId` / `.listByModelId` | read | `project:read` | `assetId` / `modelId` |
| Add gear (curated `add_line_items`) | `lineItemWrites.addNative` | M | `project:manage_line_items`, `asset:update` | `projectId`, `fields{ quantity, modelId? \| assetId? \| bulkAssetId?, type?, unitPrice?, pricingType?, duration?, discount?, discountMode?, taxRate?, isOptional?, notes?, description?, categoryId?, groupId?, groupName? }`, `includeAccessories`, `allowOverbook` |
| Add a non-stock line (service, labour, transport, misc) | `lineItemWrites.addCustomNative` | M | `project:manage_line_items` | `projectId`, `fields{ type, description, quantity, unitPrice?, pricingType?, … }` |
| Add a whole kit | `lineItemWrites.addKitNative` | M | `project:manage_line_items` | `projectId`, `kitId`, `kitLabel`, `pricingMode`, `unitPrice?`, `categoryId?`, `groupId?`, `accessoryPlan?` (the kit's extras to include or skip; absent = every Default) |
| Edit a line | `lineItemWrites.patchNative` | M | `project:manage_line_items` | `id`, `entityName`, `set{…}`, `allowOverbook` |
| Edit many | `lineItemWrites.patchManyNative` | M | `project:manage_line_items` | `ids[]`, `patch{…}` |
| Mark Internal / client-facing | `lineItemInternalWrites.setInternalNative` | M | `project:manage_line_items` | `projectId`, `target` (`lines` \| `group` \| `category`), `ids[]`, `internal` (bool) |
| Undo that flip | `lineItemInternalWrites.undoInternalNative` | L | `project:manage_line_items` | `auditId` from the flip (ids only) |
| Add an Internal item from the warehouse | `warehouseInternalWrites.addInternalNative` | L | `project:manage_line_items` | `projectId`, one of `modelId` / `kitId` / `assetId` / `bulkAssetId` / `description`, `quantity`, `categoryId?`. Returns `{ id, auditId }` |
| Undo that add | `warehouseInternalWrites.undoAddInternalNative` | L | `project:manage_line_items` | `auditId` |
| Remove an Internal item | `warehouseInternalWrites.removeInternalNative` | **H** | `project:manage_line_items` | `id` (refused `NOT_INTERNAL` / `LINE_IN_PROGRESS`) |
| Remove | `lineItemWrites.removeNative` / `.removeManyNative` | **H** | `project:manage_line_items` | `id` / `ids[]` |
| Reorder | `lineItemWrites.reorderNative` | L | `project:manage_line_items` | `items[]` |
| Re-price auto-priced lines | `lineItemWrites.recalcAutoPricedLinesNative` | L | `project:manage_line_items` | `projectId` |
| Swap the committed unit (curated `swap_asset`) | `projectLineItems.swapLineItemAsset` | M | `project:manage_line_items` | `lineItemId`, `newAssetId` |
| Valid swap candidates | `reservationConflicts.swapCandidates` | read | `project:read` | `lineItemId` |
| A job's own conflicts | `reservationConflicts.projectConflicts` | read | `project:read` | `projectId` |

Line types: `EQUIPMENT, SERVICE, LABOUR, TRANSPORT, MISC, SALE`. Pricing
types: `PER_DAY, PER_WEEK, FLAT, PER_HOUR, OPTIMIZED`. A money edit on a job
whose pricing is locked fails `PRICING_LOCKED`.

**Internal items.** Gear held for a job but never quoted or billed: it carries no
price, still holds stock and goes through the warehouse. Pass top-level
`internal: true` (beside `fields`, not inside it) to `lineItemWrites.addNative`,
`addCustomNative`, `addKitNative` and `addLineItemSmartNative` (the curated
`add_line_items` takes it too), or to a sub-hire item write. A line, a Project
Group or a category can be Internal and its contents inherit it. Reads
(`projectEquipment.browserBundle`) return `internalLineIds`, `internalGroupIds`
and `internalCategoryIds`, which already include inherited items. Flipping a
priced row on a pricing-locked live version fails `PRICING_LOCKED`; other
refusals are `INTERNAL_OPTIONAL_CONFLICT`, `INTERNAL_TYPE_NOT_ALLOWED`,
`INTERNAL_SECTION_MIXED` and `INTERNAL_INHERITED`.

## Availability & overbooking

| Job | Operation | Kind | Scope | Args |
|---|---|---|---|---|
| All bookings in a window (curated `check_availability`) | `availability.calendarData` | read | `project:read` | `startMs`, `endMs` |
| Bookings for one model / asset / kit | `availability.modelBookings` / `.assetBookings` / `.kitBookings` | read | `project:read` | `modelId`/`assetId`/`kitId`, `startMs`, `endMs` |
| Conflicts board (curated `list_overbookings`) | `overbookingBoard.bundle` | read | `project:read` | `rangeStart`, `rangeEnd` |
| Conflict counts | `overbookingBoard.counts` | read | `project:read` | `rangeStart`, `rangeEnd` |
| "What would confirming strand?" preview | `overbookingBoard.confirmImpact` | read | `project:read` | `projectId` |
| "What would moving the dates strand?" preview | `overbookingBoard.dateMoveImpact` | read | `project:read` | `projectId`, `start`, `end` |

## Assets, models, kits

| Job | Operation | Kind | Scope | Args |
|---|---|---|---|---|
| Searched / filtered / paged assets | `assets.listPage` | read | `asset:read` | `search?`, `statusIn?[]`, `modelId?`, `categoryIdIn?[]`, `locationIdIn?[]`, `conditionIn?[]`, `tagsHasSome?[]`, `isActive?`, `page?`, `pageSize?` |
| By asset tag (barcode) | `assets.getByAssetTag` | read | `asset:read` | `assetTag` |
| Units of a model | `assets.listByModel` | read | `asset:read` | `modelId` |
| Create a unit | `assetWrites.createNative` | M | `asset:create` | `modelId`, `assetTag`, `serialNumber?`, `status?`, `condition?`, `locationId?`, `purchaseDate?`, `purchasePrice?`, … |
| Edit a unit | `assetWrites.updateNative` | M | `asset:update` | `id`, `set{…}` |
| Update notes | `assetWrites.updateNotesNative` | L | `asset:update` | `id`, `notes` |
| Bulk tag | `assetWrites.bulkTagNative` | M | `asset:update` | `ids[]`, `tags[]` |
| Archive / delete | `assetWrites.archiveNative` / `.deleteNative` | **H** | `asset:update` / `asset:delete` | `id` |
| Models (catalogue) | `models.list` / `.getById` / `.detail` / `.counts` | read | `model:read` | — / `id` |
| Categories | `categories.list` / `.detail` | read | `model:read` | — / `id` |
| Kits | `kits.list` / `.listPage` / `.getById` / `.getByAssetTag` | read | `kit:read` | — / filters / `id` / `assetTag` |
| A kit's accessories (extras) | `kitAccessories.listByKit` | read | `kit:read` | `kitId` |
| Add a kit accessory | `kitAccessoriesWrites.addNative` | M | `kit:update` | `kitId`, one of `bulkAssetId` / `name`, `quantity` (1-999), `inclusion` (`DEFAULT` / `OPTIONAL`), `notes?`; at most 200 per kit. Returns `{ id, auditId }` |
| Edit a kit accessory | `kitAccessoriesWrites.updateNative` | M | `kit:update` | `id` (the accessory's), `set{ quantity?, inclusion?, notes? }`. Returns `{ id, auditId }` |
| Remove a kit accessory | `kitAccessoriesWrites.removeNative` | M | `kit:update` | `id` (the accessory's). Returns `{ id, auditId }` |
| Undo a kit accessory write | `kitAccessoriesWrites.undoNative` | M | `kit:update` | `auditId` (the `auditId` the add / edit / remove returned) |
| Locations | `locations.list` / `.listSimple` / `.detail` | read | `location:read` | — / `id` |

Asset statuses: `AVAILABLE, CHECKED_OUT, IN_MAINTENANCE, RETIRED, LOST,
RESERVED, SOLD`. Conditions: `NEW, GOOD, FAIR, POOR, DAMAGED`.

## Warehouse

| Job | Operation | Kind | Scope | Args |
|---|---|---|---|---|
| Org snapshot (curated `get_warehouse_status`) | `warehouseList.bundle` | read | `warehouse:read` | — |
| Stage containers (curated `stage_pick_list`) | `warehouseWrites.syncContainersBatch` | M | `warehouse:check_out` | `projectId`, `containerNames[]` |
| Put a unit in a container | `warehouseWrites.ensureContainerOnProject` | M | `warehouse:check_out` | `projectId`, `containerName`, `assetId`, `modelId` |
| Empty a container | `warehouseWrites.clearPrepContainer` | L | `warehouse:check_out` | `projectId`, `containerName` |
| Commit a unit to a line (curated `reserve_items`) | `warehouseWrites.reassignLineItemUnit` | M | `warehouse:check_out` | `projectId`, `unitId`, `targetLineItemId` |
| Un-prep a line (curated `release_items`) | `warehouseWrites.undeprepLine` | **H** | `warehouse:check_out` | `projectId`, `lineItemId` |
| What a scanned tag is, before a check | `scanLookup.checkCard` | read | `warehouse:read` | `value` (an asset tag or a test tag) — `kind` (`asset`/`kit`/`bulk`/`ttOnly`/`unknown`), location, the job it is on, last check, check-item count, last test & tag |
| Ad-hoc check record on a unit | `checkRecordWrites.saveAdHocCheck` | M | `warehouse:scan` | `assetId`, `bulkAssetId?`, `checks`, `incidentPlan`, `maintenancePlan`, `condition?` (`GOOD`/`FAIR`/`DAMAGED` — any failed check forces `DAMAGED`; written only if it changes the word: NEW/GOOD read Good, FAIR/POOR read Worn), `notes?` — describe first. A check photo must be a recent upload of your own (made from the check, under 6 hours old, in the org's check-photos folder); anything else is refused. Returns the `auditId` the undo takes |
| Undo your own ad-hoc check | `checkRecordWrites.undoAdHocCheckNative` | **H** | `warehouse:scan` | `forwardAuditId` — within 10 minutes of saving, the saver only, once; refuses if the asset was checked again since, its condition or a maintenance record the check opened changed since. Deletes only the records the check created; it never deletes a photo file. Returns `{ ok }` |
| Check out loose lines (curated `dispatch_gear`) | `warehouseWrites.checkOutItems` | **H** | `warehouse:check_out` | `projectId`, `items[{ lineItemId, assetId?, quantity?, notes?, includeAccessoryIds?[] }]`, `includeAccessories`, `auditIds[]` |
| Check out a kit / kits | `warehouseWrites.checkOutKit` / `.checkOutKitsBatch` | **H** | `warehouse:check_out` | `projectId`, `kitId` / `kitIds[]`, `auditIds[]` |
| Add-and-dispatch in one go | `warehouseWrites.quickAddAndCheckOut` | M | `warehouse:check_out` | `projectId`, `modelId`, `assetId?`, `bulkAssetId?`, `quantity?`, `prepContainer?` |
| Check in loose lines (curated `receive_gear`) | `warehouseWrites.checkInItems` | **H** | `warehouse:check_in` | `projectId`, `items[{ lineItemId, assetId?, quantity?, returnCondition: GOOD\|DAMAGED\|MISSING }]`, `auditIds[]` |
| Check in a kit / kits | `warehouseWrites.checkInKit` / `.checkInKitsBatch` | **H** | `warehouse:check_in` | `projectId`, `kitId`, `returnCondition` / `items[]` |
| Reverse a check-out / check-in | `warehouseWrites.undeployItems` / `.unreturnItems` (+ kit variants) | **H** | `warehouse:check_in` / `check_out` | `projectId`, `items[]`, `auditIds[]` |
| Force a stray unit back to stock | `warehouseWrites.forceReturnAsset` / `.bulkForceReturnAssets` | **H** | `warehouse:check_in` | `assetId` / `assetIds[]` |
| Revert a bad agent run | `agentRevert.revertAgentWindow` | **H** | `warehouse:revert_agent_window` + `warehouse:check_in` | `apiKeyId`, `fromMs`, `toMs` — reverses that key's check-outs/check-ins in the window; anything without a mechanical inverse is listed in `skipped`. Operator-only scope, no preset |

`auditIds[]` is accepted for UI parity; send `[]` and the server mints audit
rows from your idempotency key.

## Quotes

| Job | Operation | Kind | Scope | Args |
|---|---|---|---|---|
| Quotes on a job (with `effectiveStatus`) | `quotes.listForProject` | read | `invoice:read` | `projectId` |
| Live quote / revision state | `quotes.revisionStateForProject` | read | `invoice:read` | `projectId` |
| Send (freeze pricing, render PDF — does NOT email) | `quotesWrites.sendNative` | **H** | `invoice:publish` | `id`, `projectId`, `quoteDate`, `validityDays?`, `notes?`, `recipientContactId?`, `combineServices?`, `labelOnDocument?` |
| Mark accepted (moves job to `AWAITING_PAYMENT`) | `quotesWrites.markAcceptedNative` | **H** | `invoice:publish` | `id`, `acceptedAt?`, `acceptanceRef?` |
| Mark declined | `quotesWrites.markDeclinedNative` | **H** | `invoice:publish` | `id`, `reason` |
| Recall a sent quote | `quotesWrites.recallNative` | **H** | `invoice:publish` | `id`, `reason` |
| Start a new version | `quotesWrites.newVersionNative` | M | `invoice:publish` | `id`, `projectId` |
| Label a quote | `quotesWrites.setQuoteLabelNative` | L | `invoice:publish` | `id`, `label?` |

The sent PDF is retrievable with `get_project_document { docType: "quote" }`.

## Invoices & payments

| Job | Operation | Kind | Scope | Args |
|---|---|---|---|---|
| Invoices on a job | `invoices.listForProject` | read | `invoice:read` | `projectId` |
| One invoice (with `paymentStatus`) | `invoices.getById` | read | `invoice:read` | `id` |
| Recent across the org | `invoices.listRecentForOrg` | read | `invoice:read` | `limit?` |
| Payments on an invoice | `payments.listForInvoice` | read | `invoice:read` | `invoiceId` |
| Create a draft | `invoicesWrites.createNative` | M | `invoice:create` | `projectId`, `clientId`, `kind` (FULL\|DEPOSIT\|BALANCE\|CREDIT), `dueDate?`, `depositMode?`, `depositPercent?`, `depositAmount?`, `notes?` |
| Issue (number it, freeze, render) | `invoicesWrites.issueNative` | **H** | `invoice:issue` | `id`, `autoNumber{ format, reset, padding, parts{year,month,day} }`, `invoiceDate?`, `dueDate?`, `notes?` |
| Credit note | `invoicesWrites.createCreditNative` | M | `invoice:create` | `creditForInvoiceId`, `notes?` |
| Void | `invoicesWrites.voidNative` | **H** | `invoice:void` | `id`, `reason` — no preset grants void |
| Delete a draft | `invoicesWrites.deleteDraftNative` | **H** | `invoice:delete` | `id` |
| Record a payment | `paymentsWrites.recordNative` | **H** | `invoice:record_payment` | `invoiceId`, `amount`, `method` (BANK_TRANSFER\|CARD\|CASH\|CHEQUE\|OTHER), `paidAt`, `reference?`, `notes?` — no preset grants this scope |
| Void a payment | `paymentsWrites.voidNative` | **H** | `invoice:void_payment` | `id`, `reason` — no preset grants this scope |

"Paid" is `invoices.paymentStatus` (`UNPAID | PARTIALLY_PAID | PAID`), which
already folds in Xero-synced payments. Do not sum `payments` rows yourself to
decide whether a client has paid.

## Clients & suppliers

| Job | Operation | Kind | Scope | Args |
|---|---|---|---|---|
| Clients | `clients.list` / `.listPage` / `.getById` / `.detail` / `.projectCounts` | read | `client:read` | — / `search?`, `type?`, `page?`, `pageSize?` / `id` |
| Create a client | `clientWrites.createNative` | M | `client:create` | `name`, `type?`, `contactName?`, `contactEmail?`, `contactPhone?`, `billingAddress?`, `shippingAddress?`, `paymentTerms?`, `defaultDiscount?`, `taxExempt?`, `tags?[]`, `notes?` |
| Edit a client | `clientWrites.updateNative` | M | `client:update` | `id`, `patch{…}` |
| Client notes | `clientWrites.updateNotesNative` | L | `client:update` | `id`, `notes` |
| Archive | `clientWrites.archiveNative` / `.archiveManyNative` | **H** | `client:update` | `id` / `items[]` |
| Contacts on a client | `clientContacts.forClient` | read | `client:read` | `clientId` |
| Add / edit / remove a contact | `clientContactWrites.addNative` / `.updateNative` / `.removeNative` (**H**) | M | `client:update` | `clientId`, `name?`, `email?`, `phone?`, `role?`, `isPrimary?` / + `contactId` |
| Suppliers | `suppliers.list` / `.listPage` / `.detail` / `.subhiresPage` / `.assetsPage` | read | `supplier:read` | — / filters / `id` / `supplierId`, `page`, `pageSize` |
| Create / edit a supplier | `suppliersWrites.createNative` / `.updateNative` | M | `supplier:create` / `supplier:update` | `name`, `contactName?`, `email?`, `phone?`, `address?`, `website?`, `accountNumber?`, `paymentTerms?`, `defaultLeadTime?`, `tags?[]`, `notes?` (+ `id` on update) |
| Supplier purchase orders | `supplierOrdersWrites.createNative` / `.updateNative` (**H**) | M | `supplier:create` / `supplier:update` | `supplierId`, `orderNumber`, `type`, `orderDate?`, `expectedDate?`, `projectId?`, `status?`, `notes?` |
| Lines on a supplier order | `supplierOrderItemsWrites.addSupplierOrderItemNative` / `.updateSupplierOrderItemNative` | M | `supplier:update` | `orderId`, `description`, `quantity`, `unitPrice`, `modelId?`, `assetId?`, `notes?` (+ `itemId` on update) |

## Crew

| Job | Operation | Kind | Scope | Args |
|---|---|---|---|---|
| Members (curated `list_crew`) | `crewMembers.list` / `.listPage` / `.getById` | read | `crew:read` | — / `search?`, `department?`, `status?`, `type?`, `page?` / `id` |
| Assignments on a job | `crewAssignments.listByProject` / `.projectCrew` | read | `crew:read` | `projectId` |
| Who is free for a job | `crewAssignments.membersForAssignment` | read | `crew:read` | `projectId`, `rangeStartMs?`, `rangeEndMs?`, `search?` |
| Clashes for a job | `crewAssignments.conflictsForProject` | read | `crew:read` | `projectId`, `rangeStartMs`, `rangeEndMs` |
| Labour cost (all zeros under `noFinancials` or without `invoice:read`) | `crewAssignments.projectLabourCost` | read | `crew:read` | `projectId` |
| Assign (curated `assign_crew`) | `crewAssignmentsWrites.createNative` | M | `crew:create` | `projectId`, `crewMemberId`, `startDate?`, `endDate?`, `startTime?`, `endTime?`, `crewRoleId?`, `phase?`, `status?`, `rateOverride?`, `isProjectManager?` |
| Edit / change status | `crewAssignmentsWrites.updateNative` / `.updateStatusNative` | M | `crew:update` | `id`, … / `id`, `status` |
| Bulk status | `crewAssignmentsWrites.bulkStatusNative` | M | `crew:update` | `ids[]`, `status` |
| Remove | `crewAssignmentsWrites.deleteNative` | **H** | `crew:delete` | `id` |

Assignment statuses: `PENDING, OFFERED, ACCEPTED, DECLINED, CONFIRMED,
CANCELLED, COMPLETED`. Phases: `BUMP_IN, EVENT, BUMP_OUT, DELIVERY, PICKUP,
HANDOVER, RETURN, SETUP, REHEARSAL, FULL_DURATION`. Service types: `DELIVERY, PICKUP,
CLIENT_PICKUP, CLIENT_DROPOFF, BUMP_IN, BUMP_OUT, LABOUR, MISC` (the client types are the
client collecting from / returning to our counter; their contact fields are
`clientContactName`, `clientContactPhone`, `clientVehicle`).

## Sub-hires (gear rented in)

| Job | Operation | Kind | Scope | Args |
|---|---|---|---|---|
| List / by job / one | `subHires.list` / `.listByProject` / `.getById` | read | `subHire:read` | — / `projectId` / `id` |
| Create an order | `subHiresWrites.createSubHireNative` | M | `subHire:create` | `supplierId`, `projectId?`, `hireStart?`, `hireEnd?`, `supplierReference?`, `showOnDocs` |
| Add a line | `subHiresWrites.addSubHireItemNative` | M | `subHire:update` | `subHireId`, `description`, `quantity`, `duration`, `pricingType`, `unitCost`, `unitCharge`, `discount`, `modelId?` |
| Edit the order | `subHiresWrites.updateSubHireNative` | M | `subHire:update` | `id`, `supplierId`, `showOnDocs`, `projectId?`, `hireStart?`, `hireEnd?`, `supplierReference?`, `notes?` |
| Edit a line | `subHiresWrites.updateSubHireItemNative` | M | `subHire:update` | `itemId`, `description`, `quantity`, `duration`, `pricingType`, `unitCost`, `unitCharge`, `discount`, `modelId?`, `notes?` |
| Change status | `subHiresWrites.updateSubHireStatusNative` | **H** | `subHire:update` | `id`, `status` |
| Remove a line | `subHiresWrites.removeSubHireItemNative` | **H** | `subHire:update` | `itemId` |
| Payment status | `subHiresWrites.updateSubHirePaymentStatusNative` | M | `subHire:update` | `id`, `paymentStatus` (UNPAID\|PARTIALLY_PAID\|PAID) |

Sub-hire statuses: `DRAFT, CONFIRMED, ON_HIRE, RETURNED, CANCELLED`.

## Maintenance

| Job | Operation | Kind | Scope | Args |
|---|---|---|---|---|
| Create (curated `create_maintenance`) | `maintenanceWrites.createNative` | M | `maintenance:create` | `recordId`, `title`, `type`, `assetLinks[]`, `status?`, `description?`, `scheduledDate?`, `assignedToId?`, `projectId?`, `cost?` |
| Update / close out | `maintenanceWrites.updateNative` | M | `maintenance:update` | `id`, `title`, `type`, `assetLinks[]`, `status?`, `result?` (PASS\|FAIL\|CONDITIONAL), `completedDate?`, `assetDispositions?[]` |
| Undo a maintenance record you just created | `maintenanceWrites.undoCreateNative` | **H** | `maintenance:create` | `id` — within 10 minutes, the creator only, once, and only while untouched (unedited, same status, no other asset linked, no checkoff progress). Puts assets it placed on hold back exactly |
| Delete | `maintenanceWrites.deleteNative` | **H** | `maintenance:delete` | `id` |

Statuses: `SCHEDULED, AWAITING_PARTS, IN_PROGRESS, QA, COMPLETED, CANCELLED`.

## Test & tag (electrical safety)

| Job | Operation | Kind | Scope | Args |
|---|---|---|---|---|
| What a scanned tag is, plus the profile it is tested to | `scanLookup.testCard` | read | `testTag:read` | `value` (an asset tag or a test tag) — the `checkCard` shape plus `profile` (visual checks, electrical tests with thresholds, outlets) |
| Record a test | `testTagRecordsWrites.createNative` | **H** | `testTag:create` | `recordId`, `testTagAssetId`, `testDate`, `testerName`, the visual ticks, and each reading with **its own** verdict (`<test>Result` + `<test>Reading`). Send no `result` and no `nextDueDate`: the server derives the overall result from the verdicts and next due from the item's interval, and returns both. Every test the profile enables must be answered — a blank is rejected, send `NOT_APPLICABLE` (with no reading) to skip one; a verdict that contradicts the profile's limit is rejected. The test is held to the item's own resolved profile: `testProfileId?` may only name that profile (any other, or an inactive one, is rejected). `testDate` can't be in the future. For a multi-outlet profile send 1–50 `subTests` and `outletCount` equal to that number. `failureAction?` applies only to a derived fail |
| Undo your own test | `testTagRecordsWrites.undoCreateNative` | **H** | `testTag:create` | `recordId` — within 10 minutes of saving, the tester only, while the item is untouched and the record is still its newest; leaves an `UNDO` activity row |
| Put an item on the register | `testTagAssetsWrites.createNative` | M | `testTag:create` | `id`, `description`, `assetId?` (link an inventory asset), `equipmentClass?`, `applianceType?`, `testIntervalMonths?` — starts as not yet tested |
| Undo putting an item on the register | `testTagAssetsWrites.undoCreateNative` | **H** | `testTag:create` | `id` — within 10 minutes, the person who added it only, once, and only while the item is untouched (still not yet tested, active, unedited, no test recorded) |
| Bring a retired item back to be tested | `testTagAssetsWrites.reactivateNative` | M | `testTag:update` | `id` — a RETIRED item only (any other is refused); it returns as not yet tested |
| Undo a reactivation | `testTagAssetsWrites.undoReactivateNative` | **H** | `testTag:update` | `id` — within 10 minutes, the person who reactivated it only, once, while the item is untouched; restores its previous status, active flag and last-updated time exactly |

Readings: `earthContinuity`, `insulation`, `leakageCurrent`, `rcdTripTime`, `rcdTripCurrent`,
`microwaveLeakage` (reading + verdict); `polarity`, `rcdPushButton` (verdict only).

## Tasks

| Job | Operation | Kind | Scope | Args |
|---|---|---|---|---|
| Tasks on a job | `projectTasks.listByProject` / `.listByProjectWithRelations` | read | `work:read` or `project:read` | `projectId` |
| My open tasks (as the acting user) | `projectTasks.myOpenTasks` | read | `work:read` or `project:read` | — |
| Create / edit | `projectTasksWrites.createNative` / `.updateNative` | M | `work:update` or `project:update` | `title`, `projectId`, `dueDate?`, `assigneeUserId?`, `assigneeCrewId?`, `priority?`, `status?` |
| Delete | `projectTasksWrites.deleteNative` | **H** | `work:update` or `project:update` | `id` |

Tasks are a plain list — nothing creates, moves or closes one automatically.

## Personal scope (`self:*`)

Saved table views, notification preferences and dismissals for the acting
user — `savedTableViews*`, `userNotificationPreferences*`,
`notificationDismissals*`, and the two dashboard checklist dismissals
(`orgSetupDismissalsWrites.dismissNative` / `undismissNative`,
`orgActivationDismissalsWrites.dismissNative` / `undismissNative`; undismiss
takes the `id` the dismiss was sent with and removes only that row, only if it
is the caller's own). Need `self:read` / `self:write`.

## Not reachable, ever

API-key management, OAuth client registry, org export, site settings,
member invites/role changes, raw mirrors and backfills, the request log,
`globalSearch.search`. They are not hidden behind a scope; they do not exist
on this surface. Ask a human to do them in the app.
