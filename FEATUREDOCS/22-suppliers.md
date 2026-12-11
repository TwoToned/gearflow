# Suppliers & Purchase Orders

> _Owner: Jayden Nawotka · Last reviewed: 2026-07-25 (review quarterly — POLICY.md R-5.5)_

## Suppliers
- **Records (UX Phase 13, spec §9m):** the supplier and the order are `RecordShell` pages (`Overview · Orders · Sub-hires · Assets · History`; `Overview · Lines · Files · History`). The order names its supplier as the trail's parent (`RecordShell parent`): the top bar reads `Suppliers › Factory Sound › FQ-20836`, and no record draws a second in-page crumb. **Order hire state is derived** (`convex/lib/orderHireState.ts`): a SUBHIRE order at RECEIVED/PARTIAL with no `returnedDate` is **On hire**; with one it is **Returned**; the stored status vocabulary is untouched. Two optional `supplierOrders` fields (owner-approved, no backfill, no index): `returnDueDate` (the supplier's date; moved by `Extend hire…`, which never touches a sub-hire's `hireEnd`) and `returnedDate` (set by `Mark returned…`). Both writes record one `fieldEditUndo` audit row and their toast Undo is `undoHireChangeNative` (ids only; refused outside the server window, for another user, a second time, or if the field moved since). `Return n d overdue` is derived (`returnLateDays`) and drives the supplier list's `Due back`, `On hire now` and `Overdue returns`. **Delete** is behind Archive and absent while the supplier has orders (the server guard stays). Supplier Contacts / Documents and multi-file order Files are approved but arrive in their own slice.
- **List (UX Phase 13, spec §9f):** `src/components/people/suppliers-list.tsx` on the one `PeopleList` renderer; `SupplierTable` and the four `StatTile`s are gone. Reads `peopleLists.supplierPage` / `supplierSegmentCounts` (strip `All · Open orders · Archived`; open orders = DRAFT/ORDERED/PARTIAL). The head sub line is the spend only (`$n this year`): how many suppliers have open orders is the segment's count, and each row's `Open orders` column carries its own order count, so the line repeats neither. An empty cell on any People list (crew, clients, suppliers) is a blank `—` fact like every other list (`textFact` in `src/lib/list-views/people.ts`), never an empty cell beside a dashed money one; the phone sub-line skips it. `Spend YTD` (committed order totals ordered this calendar year) is cost: returned only when `canSeeJobCost`, otherwise absent. **That rule now also covers `suppliers.detail.spend` and the cost / charge / margin of `suppliers.subhiresPage`** (before, any `supplier:read` caller got them; a sentinel test in `convex/peopleLists.test.ts` pins it). `On hire now`, `Due back` and `Overdue returns` arrive with the order return date (slice 2). Bulk `Archive n` / `Add tag…` use the new `suppliersWrites.patchNative` (tags / isActive only, so a list verb never replaces a whole supplier); Undo restores only rows still in the state the write set.
- **List page data source (2026-07, perf fix; superseded by the above):** `SupplierTable`
  (`src/components/suppliers/supplier-table.tsx`) is server-side paginated —
  `suppliers.listPage` (filter/sort done in Convex) via `useAuthedQuery`, replacing a
  whole-org `useSuppliers` live subscription that filtered/sorted client-side. See
  `docs/designs/perf-convex-efficiency-2026-06.md` Finding #1. Unlike clients/kits,
  archived suppliers are NOT excluded by default (`isActive` is an explicit filter).
  Asset/order counts stay a separate, non-reactive cross-domain merge.
- **Routes**: `/suppliers` (list), `/suppliers/[id]` (detail). Create, edit and new-order are sheets (`?new=1`, `?edit=1`, `?new-order=1`; see "People create and edit sheets" below); `/suppliers/new`, `/suppliers/[id]/edit` and `/suppliers/[id]/orders/new` redirect to them.
- **Fields**: name (required), contactName, email, phone, website, address, notes, accountNumber, paymentTerms, defaultLeadTime, tags, isActive
- **Convex functions**: `convex/suppliers.ts` (reads: `list`, `getById`, `counts`, `detail`, `assetsPage`, `subhiresPage`; mutations: `create`, `update`, `remove`) + `convex/suppliersWrites.ts` (browser-direct: `createNative`, `updateNative`, `removeNative`)
- **Permissions**: `"supplier"` resource with full CRUD. Owner/admin: all, manager: create/read/update, member/viewer: read
- **Sidebar**: Between Clients and Locations with `Truck` icon
- **Search**: Global search matches name, contactName, accountNumber, email, tags. In PAGE_COMMANDS with `searchType: "supplier"`
- **Detail page**: Info cards (Contact, Account Details, Summary), tags, notes, 3 tabs (Orders, Assets, Subhires)
- **Delete guards**: Cannot delete supplier with linked assets, line items, or orders
- **Settings migration**: `/settings/assets` links to `/suppliers` instead of inline SupplierManager
- **Form**: `src/components/people/sheets/supplier-sheet.tsx` (a `FormSheet`; it was `supplier-form.tsx`) was built on the shared
  `SmartFormLayout` shell (`src/components/ui/smart-form.tsx`, documented in
  [08-assets](./08-assets.md#shared-shell--smartformlayout)). Single clean page:
  Identity → Contact (incl. website) → Address (`AddressInput` w/ map + lat/lng),
  with a collapsed "More details" accordion (account number, payment terms,
  default lead time, notes, tags). Sticky helper rail: Kalam tip + a live
  supplier preview card (name + primary contact). new + edit render the same
  form (edit pre-filled); pages widened to `max-w-5xl`. `supplierSchema`, server
  actions, fields and permissions are unchanged.

## Clients & Locations forms
- **`ClientTable` data source (2026-07, perf fix):** server-side paginated —
  `clients.listPage` (filter/sort done in Convex) via `useAuthedQuery`, replacing a
  whole-org `useClients` live subscription that filtered/sorted client-side. Always
  excludes archived (`isActive: false`) clients. See
  `docs/designs/perf-convex-efficiency-2026-06.md` Finding #1. Project counts stay
  a separate, non-reactive cross-domain merge. `ClientsDashboard`'s own `useProjects`
  call (aggregate revenue/count stats for one client) is a separate, not-yet-converted
  follow-up — different problem shape (aggregate, not a row list).
- **Client form** (`src/components/people/sheets/client-sheet.tsx`) and **location form**
  (`src/components/locations/location-form.tsx`) use the same `SmartFormLayout`
  shell. Client sections: Identity (name + type `Select`) → Contact → Address
  (billing + shipping `AddressInput`) → "More details" accordion (ABN, payment
  terms, default discount, notes, tags); live preview = client card (name + type
  chip + primary contact). Location sections: Identity (name + type `Select`) →
  Place (parent-location `ComboboxPicker` with inline `QuickCreateLocation`,
  `AddressInput` w/ parent-address inheritance) → "More details" accordion
  (notes, tags, default-location checkbox); live preview = location card (name +
  type chip + address w/ `MapPin`). Both: new + edit render the same form,
  `max-w-5xl` pages, `clientSchema`/`locationSchema` + actions + permissions
  unchanged.

## Supplier Orders (Purchase Orders)
- **Models**: `SupplierOrder` and `SupplierOrderItem` (Convex tables, `convex/schema.ts`)
- **Enums**: `SupplierOrderType` (PURCHASE, SUBHIRE, REPAIR, LABOUR, OTHER), `SupplierOrderStatus` (DRAFT, ORDERED, PARTIAL, RECEIVED, CANCELLED) — **doc-drift correction (WS7 #946):** this previously listed SUBMITTED/CONFIRMED, which were never the real enum values (`convex/lib/validators.ts`'s `SupplierOrderStatus`); the status machine is `DRAFT → ORDERED → PARTIAL → RECEIVED`, with `CANCELLED` reachable from any non-terminal state (`VALID_TRANSITIONS` in `convex/supplierOrdersWrites.ts`).
- **Convex functions**: `convex/supplierOrders.ts` (service-only generated CRUD + the browser-readable `listBySupplier`/`getDetail` composite reads) + `convex/supplierOrdersWrites.ts` (browser-direct: `createNative`, `updateNative`, `deleteNative`, `attachInvoiceNative`, `removeInvoiceNative`) + `convex/supplierOrderItemsWrites.ts` (browser-direct item CRUD: `addSupplierOrderItemNative`/`updateSupplierOrderItemNative`/`removeSupplierOrderItemNative`/`reorderSupplierOrderItemsNative`) — full lifecycle as of WS7 #946 (previously read + invoice-attach only; header edit, delete, and ALL item writes did not exist).
- **Order fields**: orderNumber (unique per org — WS7 #946 added the org-scoped uniqueness check `createNative` had been missing), type, status, dates, financials, supplierId, projectId, createdById, notes, `invoiceFileId` (issue #789 — see Invoice attachment below), `supplierOrderId` link from `subHires` (WS7 #946 — see [39-sub-hires](./39-sub-hires.md#purchase-order-link-ws7-946))
- **Order items**: description, quantity, unitPrice, lineTotal (auto-calculated server-side = quantity × unitPrice, never client-trusted — R-9.3), modelId, assetId, notes, sortOrder
- **Auto-calculations**: `recalcOrderTotals` (`convex/lib/recalcOrderTotals.ts`, WS7 #946) sums item lineTotals into `subtotal`, applies the **org's registered default tax rate** (`orgSettings.defaultTaxRate ?? 10` — NOT a hard-coded 10%, correcting the prior claim) to get `taxAmount`, and `total = subtotal + taxAmount`. Runs after every `supplierOrderItemsWrites.ts` add/update/remove (not reorder — reordering doesn't change money). Before WS7 #946 this function was documented but **did not exist** — supplier "Spend" was structurally $0 (see the Spend rollups below).
- **Header edit**: `supplierOrdersWrites.updateNative` (WS7 #946) — status (machine-guarded, resubmitting the same status is a no-op-allowed edit), orderDate, expectedDate, notes. `orderNumber`/`type`/`supplierId`/`projectId` are fixed at creation.
- **Status shortcuts**: Setting to RECEIVED auto-sets `receivedDate` (transition-only — re-saving the header while already RECEIVED does not re-stamp it)
- **Delete**: `supplierOrdersWrites.deleteNative` (WS7 #946) — refuses to delete an order with any asset (`assets.by_supplierOrderId`) or sub-hire (`subHires.by_supplierOrderId`) still linked to it; otherwise cascades the order's own items + invoice file. `supplier:delete`.
- **Asset integration**: `purchaseOrderNumber` and `supplierOrderId` on Asset — see the
  order-number combobox below for how these two fields are now kept in sync.
- **Line item integration**: `subhireOrderNumber` and `supplierOrderId` on ProjectLineItem
- **Type labels**: `supplierOrderTypeLabels` (`src/lib/status-labels.ts`) is the single
  source of truth for PURCHASE/SUBHIRE/REPAIR/LABOUR/OTHER display labels — the
  new-order page, the supplier detail Orders tab, and the order detail page all import
  it rather than hand-copying a local `ORDER_TYPE_LABELS` map (R-3.1; this consolidated
  three previously-independent copies in the 2026-07-25 pass).
- **New-order sheet** (`OrderSheet`, `?new-order=1` on the supplier): see "People create and edit sheets" below. It replaced the old page smart form.

### Order-number combobox on the asset form (issue #789)
`AssetForm`'s "Order #" field (`src/components/assets/asset-form.tsx`, Purchase
section) is a `ComboboxPicker` — not a free-text `Input` — scoped to the currently
selected supplier's own orders:
- **Options** come from `useSupplierOrdersBySupplier(orgId, supplierId)`
  (`src/hooks/use-supplier-orders.ts`, a reactive wrapper over
  `supplierOrders.listBySupplier`), so the list updates live as orders are created for
  that supplier in another tab.
- **Selecting an existing order** sets `supplierOrderId` on the asset (and mirrors
  `orderNumber` into the legacy `purchaseOrderNumber` string field for display/back-
  compat). If `purchasePrice`/`purchaseDate` are still empty, they're pre-filled from
  the order's `total`/`orderDate` — a convenience, not a link; editing them afterwards
  doesn't write back to the order.
- **Creating a new order** is the picker's `onCreateNew` action, which opens
  `QuickCreateSupplierOrder` (`src/components/assets/quick-create-supplier-order.tsx`)
  — the same inline-dialog pattern as `QuickCreateLocation`/`QuickCreateSupplier`
  (order number + type, supplier locked to the one already selected on the asset
  form). On create it calls `useSupplierOrderWrites().create()` (same
  `supplierOrdersWrites.createNative` mutation the full new-order page uses) and wires
  the result back into `supplierOrderId`/`purchaseOrderNumber`.
- **Changing or clearing the supplier** clears `supplierOrderId`/`purchaseOrderNumber`
  too — an order link only makes sense for the supplier it was scoped to.
- **Legacy data**: an asset with a free-typed `purchaseOrderNumber` but no
  `supplierOrderId` (pre-#789 data) shows that old value as a hint under the now-empty
  combobox rather than silently dropping it — the user picks or creates a real linked
  order to replace it.
- Built on **Radix** `ComboboxPicker`, not Base UI — required since `AssetForm` can
  render inside a modal `Dialog` (see the composition note in CLAUDE.md / FEATUREDOCS/07).
- `assetWrites.createNative`/`createManyNative`/`updateNative` org-validate
  `supplierOrderId` against `supplierOrders` via `assertRefInOrg` (by_cuid is a GLOBAL
  index) exactly like the existing `supplierId`/`locationId`/`kitId` checks.

### Order detail page (issue #789)
`suppliers/[id]/orders/[orderId]/page.tsx` — reachable by clicking an order's number
in the supplier detail page's Orders tab (both the desktop table and the
`MobileCardList` card). `RequirePermission resource="supplier" action="read"`.
- **Data**: `convex/supplierOrders.ts`'s `getDetail` query (browser-readable, org-
  checked) — one round trip for the order header, supplier name, project ref, every
  `supplierOrderItems` row (with `model`/`asset` names resolved), every asset linked
  via `assets.by_supplierOrderId` (distinct from line items — an asset can be linked
  through the asset-form combobox without ever becoming a line item, and vice versa),
  and the attached invoice file's metadata. Consumed reactively via
  `useSupplierOrderDetail` (`src/hooks/use-supplier-orders.ts`).
  **Returns `null` for a missing/cross-org order rather than throwing** — unlike
  `suppliers.detail` (which throws and is only ever read one-shot via
  `convex.query()`), this query is read through the reactive
  `useAuthedQuery`/`useQuery`, and a thrown `ConvexError` from a live subscription is
  an uncaught error that crashes the page (see `src/hooks/use-authed-query.ts`'s
  docstring on this exact crash class). The page renders that `null` as a normal
  "Order not found" state.
- **Layout**: `DetailLayout`/`DetailMain`/`DetailSidebar`/`SidebarSection` (the shared
  detail-page shell) — hero card (breadcrumb, order number, type badge, status pill,
  at-a-glance stats: item count / asset count / total / expected date) → main column
  (Line items table, Linked assets table) → sidebar (Order info: type/status/dates/
  financials/notes; Invoice).
- **Header edit + delete (WS7 #946)**: the Actions dropdown next to the order number
  (mirrors the supplier detail page's pattern) opens `OrderEditDialog` (status Select
  + order/expected date inputs + notes textarea, calling `useSupplierOrderWrites().update`
  → `supplierOrdersWrites.updateNative`) or `DeleteDialog` (→ `.remove()` →
  `deleteNative`, `supplier:delete`, blocked server-side if the order has a linked
  asset or sub-hire). This closes the gap #789 had left open (previously documented
  here as "Not built").

### Invoice attachment (issue #789)
An order has at most one invoice, so it's a plain 1:1 FK
(`supplierOrders.invoiceFileId → fileUploads.id`) — **not** a `*Media` join table.
`convex/mediaWrites.ts`'s generic add/remove/setPrimary/reorder dispatch (see
FEATUREDOCS/18) exists for genuine many-file galleries with primary-photo semantics;
reusing it for a field that can only ever hold zero-or-one file would be
over-engineering the wrong cardinality (R-3.1 — model the actual shape).
- **Upload**: the sidebar's "Upload invoice" button posts to the existing
  `POST /api/uploads` route (`folder: "supplier-order-invoices"`, `entityId: orderId`)
  — the same S3→Convex-storage pipeline every other attachment uses (FEATUREDOCS/18) —
  then calls `supplierOrdersWrites.attachInvoiceNative` to link the resulting
  `fileUploads.id` onto the order.
- **Mutations** (`convex/supplierOrdersWrites.ts`): `attachInvoiceNative` /
  `removeInvoiceNative`. Both gate on `supplier:update` (the order's parent resource —
  there's no separate `supplierOrder` RBAC resource), org-check the order and the file,
  and write an atomic audit row (`"Attached invoice to order …"` /
  `"Removed invoice from order …"`). Replacing an existing invoice (or removing one)
  deletes the superseded file's stored bytes + `storedFiles` record + `fileUploads` row
  (mirrors `files.deleteFile` / `mediaWrites.removeNative` — no ref-counting needed
  since `invoiceFileId` is that file's only referrer).
- **View**: the order detail page's Invoice sidebar section links directly to the
  file's `/api/files/{storageId}` proxy URL (from the `fileUploads` row `getDetail`
  already resolved server-side — the browser never calls `fileUploads.*` directly,
  since those reads are service-only).
- **Remove**: gated the same way as upload (`CanDo resource="supplier" action="update"`).

### Order line-item CRUD (WS7 #946)
`convex/supplierOrderItemsWrites.ts` — there was previously **no browser path at
all** for `supplierOrderItems` (the table existed with a schema and a service-only
generated CRUD file, but nothing could add/edit/remove a line item on a purchase
order from the app). Mirrors `subHireItems`' add/update/remove/reorder shape in
`convex/subHiresWrites.ts`:
- `addSupplierOrderItemNative` / `updateSupplierOrderItemNative` — `lineTotal` is
  always computed server-side (`quantity × unitPrice`), never trusted from the
  client (R-9.3); both call `recalcOrderTotals` afterward.
- `removeSupplierOrderItemNative` — deletes the item, then `recalcOrderTotals`.
- `reorderSupplierOrderItemsNative` — sortOrder only, no money change, no audit
  (parity with `reorderSubHireItemsNative`).
- All four gate on `supplier:update` (no separate `supplierOrderItem` RBAC
  resource — the spec decision to stay on the `supplier` resource, matching the
  invoice-attach precedent above).
- `useSupplierOrderWrites()` (`src/hooks/use-supplier-order-writes.ts`) wraps all
  four with `supplierOrderItemSchema.parse()` before submit.

### Supplier Contacts, Documents and an order's Files (UX Phase 13, B3)

Three org-scoped tables (owner-approved 2026-11-25), each `by_cuid` + `by_organizationId` (the org export
and erasure sweep them as DIRECT tables) + one parent index: **`supplierContacts`** (`name`, `role`,
`email`, `phone`, `notes`; cap 50 per supplier; the supplier's embedded `contactName/email/phone` stays and
is the primary), **`supplierDocuments`** (`fileId`, `name`, `kind`, `expiryDate`, `notes`; cap 100) and
**`supplierOrderFiles`** (`fileId`, `kind` PO / DOCKET / OTHER, `name`; cap 50 per order). The order's
invoice keeps its own 1:1 slot (`invoiceFileId`), so there is no INVOICE kind; the Files tab lists the
PO / docket / other files above the invoice slot. A document's **expiry state is derived on read**
(`documentExpiry` in `convex/lib/supplierRecordCore.ts`: expired, or within 30 days) and shows as a status
word on the row and a health row on the supplier's Overview; it is never stored.

- **Reads** (`convex/supplierRecord.ts`): `contacts`, `documents`, `orderFiles`, each `supplier:read`,
  parent fetched by the global `by_cuid` index and org-checked, every child row org-checked again, bounded
  by the caps. **Files** are served by `/api/files/<key>`, which authorises by the caller's org: that is
  exactly the reach of these reads because every built-in role holds `supplier:read`, so no separate download
  route is needed (the crew documents of slice 3 do need one; they are personal).
- **Writes** (`convex/supplierRecordWrites.ts`, `supplier:update`): per-row org re-check on the parent, the
  row and the file. Every write toasts with an **exact server-side Undo** (ids only; author + server window +
  once + still-as-left; `convex/lib/fieldEditUndo` for an edit, `convex/lib/rowOpUndo` for an add / remove).
  **An Undo never deletes a stored file**: undoing an add detaches the row and the uploaded file stays; undoing
  a contact removal re-creates the row from the audit snapshot. **Removing a document or an order file deletes
  its stored bytes for good**, so it is a confirmed red verb with no Undo (the same rule as removing an
  invoice).
- **Cascades**: deleting a supplier removes its contacts and documents (bytes included); deleting an order
  removes its files. The PII inventory lists all three tables.
- **UI**: `src/components/suppliers/record/` (`people-tabs.tsx`, `order-files-panel.tsx`, `record-sheets.tsx`
  on the shared `FormSheet`, `use-supplier-record-writes.ts`); Zod schemas in
  `src/lib/validations/supplier-record.ts`.

#### The shared file rules (`convex/lib/attachableUpload.ts`, `convex/lib/deleteStoredFile.ts`)

One rule attaches a file (`assertAttachableUpload`: the actor's own upload, within 10 minutes on the server clock,
in the surface's folder, in this org, and held by nothing) and one rule removes it
(`deleteStoredFileIfUnreferenced`: the bytes and thumbnail go only when nothing holds the file once the caller's own
row is gone). Supplier documents and files, the order's invoice, crew documents, `mediaWrites` and the legacy
sub-hire media path (`fileUploads.removeIfUnreferenced`) all use them. `FILE_HOLDERS` lists every `table.field`
that can hold a file; a schema-walk test fails on an unregistered `fileId` / `*FileId` / `photos` / `attachments`
field, and on an `image` / `images` / `logo` / `avatar` field not listed with a reason in `NOT_FILE_HOLDERS`
(URLs inside the settings blob are recorded in `NOT_FILE_HOLDER_SETTINGS`).

**Known limit.** Some holders have no `by_fileId` index (`supplierOrders.invoiceFileId`, the `photos` /
`attachments` arrays), so they are scanned with a cap. When a scan hits its cap the file cannot be PROVEN free, so
it fails CLOSED: an attach is refused with the distinct code `FILE_REFS_UNVERIFIABLE` ("Too many records to check
this file safely", not "already attached"), and a removal throws the same code and changes nothing (its row
removal rolls back with it; the bytes are never silently kept while the UI says they are deleted). In an org big enough to hit a cap every
attach of the affected kind is refused until a holder index exists; adding one is a schema change that needs the
owner's decision (it is not part of Phase 13).

### Supplier spend rollups (WS7 #946)
`suppliers.detail` (`convex/suppliers.ts`) gains a `spend` object, shown on the
supplier detail page's hero strip (headline "Spend" figure) and a dedicated
"Spend" sidebar section (breakdown):

- **`committedOrderSpend`** — sum of `order.total` for orders with status
  ORDERED/PARTIAL/RECEIVED (DRAFT is a quote, not yet committed; CANCELLED never
  happened).
- **`subHireSpend`** — sum of `subHire.totalCost` for sub-hire heads with status
  NOT IN (DRAFT, CANCELLED) — the same "active cost" convention `recalc.ts`'s
  `subHireCostTotal` uses.
- **`totalSpend`** — the two above, **de-duplicated for linked pairs**: a sub-hire
  linked to a committed order (via `subHires.supplierOrderId`) counts ONCE — at the
  order's `total` if it's RECEIVED (now invoiced), else at the sub-hire's quoted
  `totalCost` (not invoiced yet). Unlinked orders/sub-hires count normally. The
  de-dup algorithm is `convex/suppliers.ts`'s exported `computeSupplierSpend` (a
  plain function, unit-testable without a Convex harness — see
  `convex/suppliers.test.ts`'s dedup fixture).
- **`openOrderCount`** — orders with status DRAFT/ORDERED/PARTIAL (not yet
  RECEIVED or CANCELLED).
- **`variance`** — `{ total, linkedCount }` across every linked pair (regardless of
  order status): `order.total - subHire.totalCost` once the order carries a total.
  Informational only — never feeds the P&L (see [10-projects](./10-projects.md#operational-pl-panel)).

**Subhires tab (visible behaviour change)**: `suppliers.subhiresPage` now returns
sub-hire **heads** (order #, status, cost/charge/margin, project, linked PO)
instead of the old `projectLineItems`-based read, which could only show a raw line
item (model/description/qty) with no order-level cost/charge/margin/status. See
[39-sub-hires](./39-sub-hires.md#purchase-order-link-ws7-946) for the FK this
connects to.

## People create and edit sheets (UX Phase 13 slice 4)
A client, supplier, crew member and supplier order are each created and edited in ONE `FormSheet`
(`src/components/people/sheets/`: `ClientSheet`, `SupplierSheet`, `CrewSheet`, `OrderSheet`). They replace the
`ClientForm` / `SupplierForm` / `CrewMemberForm` pages and the order page's edit dialog.

- **The URL is the state** (`sheet-url.ts`, hosted by `people-sheet-hosts.tsx` in the clients / suppliers / crew
  layouts): `?new=1` on a list creates, `?edit=1` on a record edits, `?new-order=1` on a supplier creates an order and
  `?edit=1` on an order edits it. Closing drops the param and keeps the rest. `/clients/new`, `/clients/[id]/edit`,
  `/suppliers/new`, `/suppliers/[id]/edit`, `/suppliers/[id]/orders/new`, `/crew/new` and `/crew/[id]/edit` only redirect
  here. A record the URL names that does not exist says so once and closes; a caller without the permission gets no sheet.
- **Fields**: each edit opens with every stored field the form holds (`edit-values.ts`), so a save never blanks one it
  did not show. An order edit changes only status, dates and notes (number, type and supplier are fixed at creation).
  Create is the plain primary; crew also offers `Save and add another` (the sheet stays open, the name clears, type,
  status and department carry over).
- **Undo, ONE toast** (`use-sheet-announce.ts`, `announceListWrite`): the write hooks return `{ id, auditId }` and the
  toast's Undo takes only those ids, server side. A create is `peopleCreateUndo.undoCreateNative`: the create's audit row
  (`recordRowOp`, `details.rowOp`) proves the author, the 10-minute server window, once, and the org / entity / table;
  it removes the record only while it is exactly as created (never edited, and referenced by NOTHING: the blockers come
  from ONE table to foreign-key map, `convex/lib/peopleReferences.ts`, with a schema-walk test that fails for any field
  whose NAME contains crew / supplier / client / subhire, or that is typed `v.id("clients" | "suppliers" | "crewMembers" |
  "supplierOrders" | "subHires")`, that is not in it, as a blocker or `ignored` with a reason; the walk is itself
  mutation-tested with fake non-conventional fields) and names what blocks it; it removes the client's primary contact the
  create wrote, never a stored file. An edit is the field-edit Undo (`peopleBulkWrites.undoManyNative`, or
  `supplierOrdersWrites.undoHireChangeNative` for an order): each `updateNative` writes ONE audit row holding the
  before/after of only the fields it changed (`recordFieldEdit`), and the Undo restores a field only while it still
  holds what that save left, keeping and naming the rest. Only the fields in `lib/peopleEditFields.ts` are written,
  audited or restorable (a crew member's server-owned `icalToken` / `icalEnabled` are refused by `updateNative`, never
  copied into a snapshot), and a crew member's pay rates are restored only for a caller who can see crew pay. An order's
  status Undo cannot bypass the status machine (`lib/orderStatusMachine.ts`, also the order sheet's status options): a
  step back out of a terminal state is allowed only while the forward write is still the LAST thing that happened to the
  order and no asset is linked, and an order not on hire can never be left with a `returnedDate`.
- **A blank field clears** (client): the sheet sends the blank optional fields as `clear` (`clearedClientFields`,
  `CLIENT_CLEARABLE_FIELDS`), because an absent patch key keeps the stored value; optional money is `blankableNumber`.
- **New job for client…** (client ⋯ menu and the list row) opens `/projects/new?clientId=` (`newJobForClientHref`); the
  wizard presets the client.
- Tests: `convex/peopleCreateUndo.test.ts`, `convex/sheetEditUndo.test.ts`, `sheets/__tests__/people-sheets.smoke.test.tsx`
  (each sheet rendered open) and `people-sheet-hosts.test.tsx`.

## Record list tabs (UX fidelity, spec §4.1 / §9m)

Every People record's list tab (and the Maintenance, Test & tag and Category records') renders through ONE
`RecordRows` (`src/components/people/record-rows.tsx`, re-exported from `record-shell.tsx`), a thin config layer over
`LineRowList`, never a hand-built list:
- **Words** (`All 14 · Open 3 · Completed 11`): a row joins a word by listing its key in `row.words`; `All` is implicit.
- **Checkboxes + BulkBar**: only when the tab passes `bulk(ids)`, and only for verbs an existing write backs (the
  client Jobs / Quotes & invoices tabs have `Copy n numbers`; the crew tabs use the planner's and the timesheet
  builders). The record's phone dock holds ONE thing: the sticky `Edit` (`RecordShell` `phonePrimary`) or the
  BulkBar (`record-shell-context.tsx` reports the selection to the shell).
- **Row ⋯**: `row.menu`, an `ActionMenuSpec` from a pure builder in `src/lib/row-actions/` (absent-not-disabled,
  red last with a confirm). `trailing` is the legacy inline control (contacts / documents keep it).
- **Footer and Show more**: `footer` (totals, hours, `Outstanding $… · n overdue`) replaces the `n nouns` default;
  `Show 25 more · n left` pages locally.
- **Money columns**: `amount` is a money fact (`null` is blank, never $0). A tab shows one only when the read
  carries it behind the right line: the client Jobs tab shows no per-job amount (the jobs read carries none), the
  Quotes & invoices amount is the invoice total (the whole tab is absent without the job-cost line), and a supplier
  order's total is whatever `supplierOrders` returns.
Client: **Jobs** (`Open · Completed`, dates, ⋯ Open / Equipment / Finance / Copy job number, `+ New job`) and **Quotes &
invoices** (ONE list, `Quotes · Invoices · Overdue`; ⋯ Open in Finance / Open PDF only when `hasPdf` / Copy number).
Supplier: **Orders** (`Open · Overdue`, ⋯ Open / Edit order… / Copy order number, `+ New order`, Spend footer behind
the job-cost line). Order record: ⋯ gains Attach / Replace supplier invoice… (opens Files) and the job links, health
`Supplier invoice not attached` has `Attach ›` (Payment then does not say `Not attached` again), and the Overview's Lines head
links to the job's Equipment. **Each fact once** (sweep): the header meta is identity only (type, supplier, job; the
phone line adds the dates and total, the phone having no rail); the Overview headline is one sentence (`4 units on
hire`, never the pill's bare word) with no lead, since Dates and Payment hold every date and figure; there is no
Order column (number, type, supplier and job are the header's); Terms shows only the supplier's own terms (the org
default is absent); an order with no files says `None yet` once.

### Record Overview, rail, History, Contacts and Files (UX fidelity run 2, spec §9m)

- **`Edit` is the red primary on every People record** (P6, integration): `RecordShell` passes `editAsPrimary` to `DetailHeader`, so
  `Edit` is the one red button in the head, and a record that has its own primary (`Record test`) keeps `Edit` as the quiet line
  button beside it. The phone keeps the sticky `Edit` above the bottom nav, and the header drops its own `Edit` while that
  bar shows it (never two red `Edit`s one screen apart).

- **One Overview kit** (`src/components/people/record-overview.tsx`), drawn on the record-card kit since 2026-12-11
  (`src/components/ui/record-cards/`, DESIGN.md "Record cards, one size smaller"), so every People record follows it:
  `OverviewHero` is the lead card (overline, headline, lead; `media` puts the crew photo inside it) and, when anything
  needs a look, a `Needs a look` checks card under it (each health row the button to its fix; with none the lead card
  says `allClear`), `FactsBand` / `Column` are small cards side by side (stacked on a phone), `OverviewRows` (`Open jobs n · All 14 jobs ›`, `Open orders`, `Upcoming calls`),
  `NotesBlock` (a card: `Edit notes` / `Add a note`; every text link on a People record, `LinkButton`, is the card kit's blue `CardTextLink` / `CardTextButton`, never a muted grey word), `RecentBlock` (`card` on an Overview; the newest four audit rows as muted lines, `History ›` when the record has a History tab; the model, kit and location Overviews and the model rail use the SAME block, never the badged `ActivityTimeline`), and `RailBlock` /
  `Line` for the per-record rail. A pay or money fact is passed only when the page has it (absent, never zero).
  An Address column with nothing on file says `No address` (muted), so its `n contacts ›` link never reads as the address.
- **Rails are tailored**: Client = Account (outstanding, invoiced · jobs), Billing, Billing address; Crew = This week
  (calls · h, unconfirmed, `Message first`), Rates (pay line only), Role; Supplier = On hire (units, worst overdue),
  Account (+ Spend behind the job-cost line), Address; Order = Total (with the invoice state), Hire (`Dates` on a purchase, Received not Picked up, no Returned), and the job's
  `Equipment ›` (the supplier and job are the header's meta).
- **History** (`record-history.tsx`) is the Discussion rendering: a one-line composer (`Leave a note for the team`,
  Post) that creates an entity comment thread (`collaboration.createThread`, the write the old Comments button used),
  words `All · Notes · Changes`, day headings, `time who what`, `Show 25 more`, `n events · newest first`. A thread's own
  `started a discussion` audit row is dropped so a note never shows twice.
- **Client**: Overview lead `n jobs · k open · $X invoiced` (invoiced = non-void invoice totals; a quote total needs
  backend); health rows add `Not mapped to a Xero contact` (`Map ›`, Xero-linked orgs only), `No primary contact`, and
  `Chase ›` on an overdue invoice. Contacts is a record list over the existing `clientContactWrites` (`Edit… · Make
  primary · Email · Remove…`, `+ Add contact`); Files is a record list (`Open · Download · Remove…` without Undo,
  `Upload`, bulk `Download n`). ⋯ is Edit client… · New job for this client · Change Xero mapping… / Map to Xero… (Xero
  orgs) · Merge · Clients · Archive client… / Restore client. `Sync now` has no write yet.
- **Supplier**: headline counts UNITS on hire (`supplierOrders.listBySupplier` now returns `units` and `expectedDate`,
  derived from the items it already reads), health adds the next delivery and `No contact on file`, Overview lists Open
  orders, Tags, Spend (job-cost line); the hero's lead is `Used on n jobs` only (the tags are the Tags block's, never
  repeated as a lead). Sub-hires rows lead with the job, charge on the right, ⋯ Open order / Open job.
  Contacts / Documents use the shared row builders (`Email`, `Download`, `Change expiry…`, `Upload`, bulk `Download n`,
  expiring-within-30-days footer); ⋯ gains Add contact… / Upload document… (they land on the tab with `?add=1`).
  A supplier contact has no primary, so `Make primary` stays absent.
- **Order**: Lines is a record list (qty on the right, line total behind the cost line) with linked assets under it;
  Files is ONE list with the supplier invoice as a row of its own kind; Delete order uses the menu's own confirm (the
  separate dialog is gone). Overview adds Terms (the supplier's), the order number as the Purchase order fact (there is
  no separate PO field), a Lines summary, Files summary, Recent, and the health row's `still needed on #job until
  <date>` (`getDetail` now returns the job's `rentalEndDate`). Receive the gear…, Duplicate order and per-row Extend /
  Mark returned stay absent (need backend).

### People record backend (BK-P)

- **Duplicate order** (`supplierOrdersWrites.duplicateNative`, `supplier:create`): a DRAFT copy of the header and its lines
  named `<number> (copy)`; lines keep description / quantity / price / model / notes but not the asset link; dates, hire
  dates, invoice, files and the PO number do not travel. Its Undo (`undoDuplicateNative`, ids only, author + window + once)
  deletes the copy only while it is exactly as created (header `updatedAt` unchanged, the same lines unedited, nothing
  linked). It is on the order page ⋯ and the supplier Orders row ⋯.
- **Extend hire… / Mark returned…** are Orders-row verbs over the existing `extendHireNative` / `markReturnedNative` (shown
  only for an order on hire, `isOnHire`); the dialog is the order page's `HireDateDialog`.
- **Receive the gear…** is NOT a new write: it is the header edit (`updateNative`) moving the status to RECEIVED (legal
  moves from `orderStatusMachine`), with the other header fields resent unchanged and the existing exact
  `undoHireChangeNative`. Shown while `canReceiveOrder(status)`.
- **PO number**: `supplierOrders.poNumber` (optional, <= 100), set on the order sheet, shown as the `PO number` fact, covered
  by the edit's field-diff Undo. Our own `orderNumber` is unchanged; a duplicate does not copy it.
- **Supplier contact Make primary** (`supplierRecordWrites.makeContactPrimaryNative`): `supplierContacts.isPrimary` is
  exclusive (absent = false); the Undo (`undoMakeContactPrimaryNative`, ids only) restores the previous primary and refuses
  once another contact became primary.
- **Client totals** (`clientRecord.clientAccount`, behind `canSeeJobCost`, so the whole read is `null` for a noFinancials
  key): `jobTotals` (a job's stored `total`; no entry when it has none), each quote's frozen `snapshot.total`, and `facts`
  `{ quoted, lifetime }` from the Clients list's own `clientFacts` (never a second formula). The Overview says each
  figure once: `1 open job` when every job is open, `quoted` only when it differs from lifetime, Billing lists only
  what the client overrides (else one muted `Org defaults`), the Xero column only names a mapped contact (unmapped is
  the health row with its Map ›), and `All n jobs ›` only when Open jobs doesn't already show them all.
  The supplier Overview follows the same rule: no Open orders block with none open (the headline says `0 open
  orders`; New order is in ⋯), no `0 orders` under Spend, no `0 contacts ›` beside the no-contact health row,
  Account lists only what the supplier sets (else `Org defaults`), and Tags is absent with none.
- **History type words** (`activityLog.recordHistory`, `convex/lib/historyType.ts`): a client / crew / supplier / order's own
  audit rows plus its jobs' and invoices' / calls' and time entries' / orders' rows, bounded and newest first, each with a
  type DERIVED from its own entity / details (Jobs · Money, Calls · Time, Orders, Status · Files). Never a stored word. A
  client's invoice rows exist only for a caller who sees job cost.
- **Not built**: Xero `Sync now` on a client (the integration only syncs payments org-wide and pushes one invoice; no
  per-client sync exists).

### Order sheet: Supplier and For job
On create the order sheet shows the supplier (read-only: it is raised from the supplier's page) and an optional server-searched `For job` picker backed by the order's existing `projectId`.
