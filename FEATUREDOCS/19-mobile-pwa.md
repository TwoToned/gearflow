# Mobile & PWA

> _Owner: Jayden Nawotka · Last reviewed: 2026-07-23 (review quarterly — POLICY.md R-5.5)_

The compliance target is **DESIGN.md §15 (Mobile Rules)** and **§16 (Bottom Nav)**.
Those sections are the spec; this file records how the app implements them.

## Automated compliance guard

`src/lib/__tests__/mobile-compliance.test.ts` runs in normal CI (`pnpm test`) and
statically enforces three §15 rules that **typecheck, lint and `next build` all
pass on when violated** — they only show up when you open the app on a phone:

1. No unprefixed `grid-cols-3`+ (§15 caps mobile at 2 columns).
2. Every `opacity-0 group-hover:opacity-100` control also un-hides under
   `pointer-coarse:`. Tailwind gates `hover:` behind `@media (hover: hover)`, so
   without this a hover-reveal control is **invisible and untappable** on touch.
3. No `<Button size="icon">` shrunk below 44px without either a breakpoint
   restore (`size-11 sm:size-8`) or the `.touch-target` class.

Each rule has an allowlist keyed by file path, with a reason. Add to the
allowlist rather than loosening the pattern.

Playwright (`playwright.config.ts`) additionally defines `mobile-chrome`
(Pixel 5), `mobile-safari` (iPhone 12) and `tablet` (iPad Mini) projects. Those
device profiles carry a **coarse pointer**, which is what actually activates the
`pointer-coarse:` styles and the `.touch-target` media query — a narrow desktop
window does not.

## PWA Configuration
- Manifest: `public/manifest.json` — `display: standalone`, start URL `/dashboard`, espresso `theme_color`/`background_color` (`#141210`). Icons: 192/384/512 (`purpose: any`, the R mark in cream on an RVLT-red rounded tile) + a full-bleed `icon-512-maskable.png`; `apple-touch-icon.png` (180, full-bleed) and `src/app/favicon.ico` use the same artwork. Source SVG: `public/icons/icon.svg` (DESIGN.md §19.1 of rvlt-designlanguage v1.2.0).
- Service worker: see "Service worker" below.
- Offline page: `src/app/offline/page.tsx`
- Meta: `apple-mobile-web-app-capable: yes`, `statusBarStyle: default` (was `black-translucent` until 2026-12-16: a translucent bar draws the page under the status bar, and iOS lays its own top-edge blur over that strip, which made the top bar's title and icons hazy in the installed app). `themeColor` is the app's paper per scheme (`#F4EEE1` light, `#141210` dark). iOS reads the status-bar style when the app is added to the Home Screen, so an installed copy may need removing and re-adding to pick it up.

## Service worker
Built by Serwist (`@serwist/turbopack`): `src/app/serwist/[path]/route.ts` bundles
`worker/sw.ts` with esbuild at `next build` and serves it, statically, at `/serwist/sw.js`
(header `Service-Worker-Allowed: /`), registered with scope `/` after page load by
`ServiceWorkerRegister` (`src/components/providers/service-worker-register.tsx`, mounted in
`src/app/layout.tsx`, off in development). Not Serwist's `SerwistProvider`: it would add
`@serwist/window` to every first load and caches visited pages by default. It replaced `@ducanh2912/next-pwa`, a webpack
plugin: under the Turbopack build it emitted nothing, so production had no worker.

- **Precache:** the build's `/_next/static` JS and CSS, the Latin font subsets, the manifest,
  the login sticker and `/offline` (about 3.5 MB gzip on a fresh install; after that a deploy
  downloads only the chunks whose hashed names changed, in the background). A page's code
  then comes from the phone, not the network. Only files the middleware serves without a
  session are listed, so an install that starts on `/login` can't fail on a redirect.
- **Never stored:** pages, RSC payloads, API and Convex traffic. Navigations are
  `NetworkOnly` with navigation preload and fall back to `/offline` only on a network error.
  Signed-in data must not outlive a sign-out on a shared device.
- **Updates:** `skipWaiting` + `clientsClaim`; old precaches are removed on activate. A tab
  still running the previous build that asks for a chunk that is gone gets `ChunkReload`'s
  reload.
- **Push and cleanup:** `worker/push.ts` (push, notificationclick, removing caches that older
  next-pwa workers created).
- `src/middleware.ts` exempts exactly `/serwist/sw.js` (tested in
  `src/middleware-static-resources.test.ts`).

## iOS PWA Viewport Fix (`src/app/globals.css`)
With `viewport-fit: cover` + `black-translucent`, iOS pushed content into the status bar but didn't extend viewport height, leaving a bottom gap. The rule stays (with `default`, `env(safe-area-inset-top)` is 0 and it is a no-op):
```css
html { min-height: calc(100% + env(safe-area-inset-top)); }
@media (max-width: 767px) {
  .app-shell { position: fixed; inset: 0; overflow: hidden; }
}
```

**Consequence for testing:** because `.app-shell` is `position: fixed` on mobile,
`window.scrollTo()` does nothing. The scroll container is `<main>`. Scroll it
directly (`document.querySelector("main").scrollTop = N`).

## Safe Area Pattern
**Always use inline styles for `env()` values** — Tailwind arbitrary values don't reliably preserve `env()`:
```tsx
// CORRECT
style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
// WRONG - may not work on iOS
className="pt-[env(safe-area-inset-top,0px)]"
```

Applied on: TopBar, Sheet (sidebar), full-screen mobile dialogs, MobileNav, AdminShell, and the page-owned phone heads (job page, warehouse job) that replace the TopBar on a phone (`useOwnPhoneHead`).

## App Layout Structure (mobile)
```
div.app-shell (position: fixed, inset: 0, flex column, overflow: hidden)
├── SidebarProvider (flex-1, min-h-0)
│   └── SidebarInset (min-h-0, flex column)
│       ├── TopBar (sticky, paddingTop: safe-area-top)
│       └── main (flex-1, overflow-y-auto overflow-x-clip ← content scrolls here)
└── MobileNav (shrink-0, paddingBottom: safe-area-bottom, md:hidden)
```

⚠️ `main` is `overflow-x-clip`. Horizontal overflow is **cut off, not scrollable** —
an element that extends past the viewport is silently unreachable, not
swipe-able. This is how the primary CTA on six list pages ("New job", "New
model", "Export CSV") went missing until the DataTable toolbar was made to wrap.

## Mobile Bottom Nav (`src/components/layout/mobile-nav.tsx`)
- Flow element (NOT position: fixed) — sits at bottom of flex column
- 5 slots (6a, D1/D65): **Home, Jobs, Scan, Warehouse, More**. Scan is a raised
  50 px red `<button>` (opens the camera from the tap, mounted only while open, so
  the five iOS rules in CLAUDE.md hold via the dialog's own teardown). A role
  without warehouse loses Scan and Warehouse.
- **Scan entry** (`src/components/scanner/shell-scan.tsx`): a page may register a
  handler with `useScanTarget(handler)` (`scan-target.tsx`); the decoded value goes
  to it and the camera closes (one-shot). A page that shows live results registers
  `useScanTarget(handler, { panel: true })`: the shell's camera then keeps scanning and
  renders an empty panel slot that the page portals its own panel into
  (`useScanPanelHost`; `useLiveScanPanel` does both). The warehouse job's smart scanner,
  the floor's Look up and Receive, and a location's Put away / count do this, so the
  centre Scan there shows the same live results as the page's own camera.
  **Every scanner entry point keeps scanning with a live panel** (audited 2026-12-14): the
  centre Scan and the palette's `Scan a tag` (`ShellScan`; on these pages it shows the page's
  own panel), the warehouse job dock (smart scanner), the floor and Returning docks (their
  strips), Put away and the location count (their last scans, the count's tally), the Scan
  page (`ScanLivePanel`: names the loaded tag; `Check AURA-01 ›` closes onto the card, and an
  unsaved check waiting on Keep / Discard says `Review`), an asset's `Scan a tag from …`
  (what each scan did: confirmed / opened / not found), the Assets list (`ScanFindPanel`: how
  many rows the tag matches, `Show them`), and every tag field's camera (`AssetTagInput`:
  each read goes into the field at once and the panel lists the reads). A
  panel button closes the camera it sits in with `useCloseCamera` (the dialog's own, or the
  shell camera's through the registry for a portalled panel). Only a host passing
  `continuous={false}` to `AssetTagInput` / `ScanButton` still closes on the first read. With none registered, the camera keeps
  scanning and its live panel shows the `convex/scanLookup.resolve` lookup
  (`use-scan-lookup.ts`, once per tag in frame) in the smart scanner's look: the same mode pill
  (`Look up a tag`, its menu links to the scans that live on their own pages) and a card with four states: found
  (`Open asset ›` / `Open kit ›` / `Open test record ›`, plus one row per job the tag is on now, from the lookup's
  `activity`, with the stage that moves it on: `Pick ›` / `Load out ›` / `Receive ›` to that job's warehouse page;
  every link closes the camera), not found, error/offline, no permission. Phase 3 adopts the registry on the warehouse job page. Phase 4's
  floor registers one per mode: on the board the scan goes to `Look up` (rings the
  card / names the tag's job), in Returning mode to `Receive` (returns it, with the
  toast's Undo). The floor's mode is the URL (`?mode=`), so the contract is "the
  open mode", never a second camera.
- Everything else (Crew, Assets, Finance, Schedule, Test & Tag, Maintenance, the
  People group, Settings, Account, plus Jobs/Warehouse sub-pages) is in the **More
  sheet** (`more-sheet.tsx`), built from `NAV`; More is lit on any non-tab module.
  The hamburger drawer is gone on phone (`AppSidebar` renders nothing there).
- IA changes are one edit in `src/lib/nav.ts` (see FEATUREDOCS/29).
- **Counts on More rows** (UX Phase 11, S4, §6d.6): a NAV row (or sub) names a
  `count` source (`NavCountSource`, `src/lib/nav-counts.ts`); `moreSheetGroups`
  passes it through and the row reads it with `useNavCount`
  (`src/hooks/use-nav-counts.ts`):
  - `navCounts.get` (`convex/navCounts.ts`) for assets (the Assets page's own ROW figure: the O(1) serialised
    counter plus active bulk rows, never bulk quantity, `convex/lib/assetRowCount.ts`, owner 2026-12-09), Test &
    tag overdue, Maintenance open · overdue, Returns overdue (the shared overdue
    rule), Clients, Suppliers, Locations and crew. Each source is org-guarded on its
    own resource AND role-checked (`callerMayRead`): a role that can't read it gets
    `null`. Reads are org-index-first, filtered, then capped at 200, with `truncated`
    (`200+`). No new index. Maintenance's open and overdue are the ONE definitions in
    `convex/lib/maintenanceOpen.ts` (open = scheduled + the holding statuses
    AWAITING_PARTS, IN_PROGRESS, QA; overdue = scheduled / in progress past its date),
    the same the Maintenance page's Open / Overdue tiles and Home's maintenance-due
    count read. Returns reads one line per job (presence only). The validator is
    built from `NAV_COUNT_SOURCES`.
  - Finance (`1 overdue`) and Overbookings (`5 overbooked`) reuse
    `financeOrg.counts` (which also checks the role's `invoice:read`, since it returns
    a dollar total, and answers `null` rather than throwing without it) and
    `overbookingBoard.counts` (already role-checked).
  - Rows mount only while the sheet is open and only for the rows the role kept, so
    a count is subscribed exactly while it can be seen. A row is visible for ANY
    action on its resource (nav visibility), but its count is a data read: it runs
    only with that resource's `read` (`canReadResource`, `NAV_COUNT_RESOURCE` in
    `src/lib/nav-counts.ts`), so a role holding only `invoice:create` sees Finance
    with no count and never fires the finance read. `formatNavCount` words them:
    totals muted (shown at 0), exceptions as a dot-word and absent at 0.
  - Crew (UX Phase 15) carries the `crew` source on its ONE row: the org's crew
    members that are not archived, a muted total like Clients, read only with
    `crew:read`. The Planner sub-row carries no count.

## Card lists, not data tables (§15)

`DataTable` (`src/components/ui/data-table.tsx`) renders a **card list below `md`**
and the table at `md` and up. Both trees are in the DOM; the swap is a pure CSS
breakpoint (`md:hidden` / `hidden md:block`), which avoids a hydration flash and
keeps the hidden tree out of the accessibility tree (`display: none`).

Columns declare the slot they occupy in the card via `ColumnDef.mobile`:

| Role | Meaning |
|---|---|
| `title` | Primary identifier. One per table. |
| `subtitle` | One secondary line under the title. |
| `badge` | Status pill, top-right. Keep to 1–2. |
| `meta` | Label/value pair in the 2-column meta grid. **The default.** |
| `actions` | Trailing overflow menu. |
| `hidden` | Omitted from the card. |

With no annotation at all, the first visible column becomes the `title` and the
rest become `meta` — a table gets a usable card layout for free.

Two things to know when annotating:

- **Composite title cells.** Several `title` cells already render a muted subline
  inside them (project name → client, crew name → "role · department", asset
  model → category). Mark that underlying column `hidden`, or the card prints the
  value twice.
- **Empty values.** A meta pair is dropped when its value is empty, so cards
  don't print "—" noise. This is inferred from `accessorKey`. When a column has a
  custom `cell` and no accessor, give it `mobileEmpty: (row) => boolean`.

Opt out with `mobileCards={false}` only for genuinely grid-shaped data where a
horizontally scrolling table beats cards.

### `MobileCardList` — cards for bespoke `<Table>` sub-tables
Many surfaces are a bespoke ui `<Table>` (a detail-page sub-table, a settings list),
not a full `DataTable` — they shouldn't inherit DataTable's toolbar / filter / search /
pagination, but they still need cards below `md`. `MobileCardList` (exported from
`components/ui/data-table.tsx`) is the DataTable card renderer extracted standalone: it
takes the same `ColumnDef[]` mobile roles (`title`/`subtitle`/`badge`/`meta`/`actions`)
and renders just the card list. Pair it with the existing desktop table via a CSS
breakpoint swap (both mount, one is `display:none` — hydration-safe, same as DataTable):

```tsx
const cols: ColumnDef<Row>[] = [
  { id: "name", header: "Name", mobile: "title", cell: (r) => <Link …>{r.name}</Link> },
  { id: "status", header: "Status", mobile: "badge", cell: (r) => <StatusIndicator … /> },
  { id: "created", header: "Created", mobile: "meta", cell: (r) => fmtDate(r.createdAt) },
];
<div className="hidden … md:block"><Table>…existing table…</Table></div>
{rows.length > 0 && <MobileCardList className="md:hidden" data={rows} columns={cols} getRowId={(r) => r.id} />}
```

The `columns` `cell` renderers MUST be pure/presentational (they render on both
breakpoints). Reuse the exact JSX the desktop `<TableCell>` renders. Converted so far:
`clients/[id]`, `suppliers/[id]`, `locations/[id]`, `assets/registry/[id]`,
`assets/categories/[id]`, `assets/models/[id]`, `kits/[id]`,
`settings/check-items`, `settings/services`, `settings/test-and-tag/profiles`,
`model-roi-tab` (projects list), `auditor/[token]` (public report),
`model-checks-tab` + `kit-checks-tab` (checklist editors — reorder ▲▼ is
desktop-only, dropped on mobile), `test-and-tag/[id]` (test history — row
expansion is desktop-only), `sub-hire-expanded-items` (flattened grouped items),
and warehouse `close-out-tab` (read-only exceptions as scan-card-style cards —
inline, since the `scan-card.tsx` primitives all require an interactive control),
`crew/[id]` (assignments, availability, time-entries sub-tables). The project
**crew panel** (`crew-panel.tsx`) uses the equipment-style self-branch card
instead (its `AssignmentRow`/`PhaseGroup` render a card below `md`) because it
has bulk-select + an inline status control MobileCardList can't host. The
**sub-hire order dialog** (`sub-hire-order-dialog.tsx`) likewise self-branches its
`SubHireItemRow` item tables to cards below `md` (the dialog itself is already a
scrollable `max-h-[85vh]` sheet). With this the bespoke-table→cards sweep is
**complete** — every operator-facing list table renders as cards on a phone.
Genuinely grid-shaped
surfaces (calendars, the crew planner matrix, ROI/allocation matrices, the print
pull-sheet, desktop-only admin) stay tables — do NOT `MobileCardList` those.

### Project equipment tab — table on desktop, cards below `md`
The equipment tab (`components/projects/equipment-tab.tsx`) is a bespoke table, not a
`DataTable`, so it can't inherit the free card layout. Instead each row component in
`components/projects/equipment-rows.tsx` (`LineItemRow`, `GroupRow`, `SubHireGroupRow`,
`CategoryRow`) **self-branches on `useIsMobile()`**: desktop returns its `<TableRow>`,
mobile returns a card variant that reuses the row's already-computed vars and live
Convex subscriptions (collaboration lock chip, `ReviewMarkerBadge`, comment-thread
count/panel, per-unit `LineAssetsIndicator`). The card presentation primitives live in
`components/projects/equipment-cards.tsx` (`MetricLine`, `GroupCard`,
`CategoryCardHeading`, `CardAddButton`), styled to match the warehouse `scan-card.tsx`
family.

**Three-tier card style (so the nesting reads at a glance):**
- **Container cards** — project groups, sub-hire groups, and kits / accessory-parents
  (any line with children). `bg-card` + **`ring-1 ring-line-2`** (heavier edge), a
  leading glyph (`Container` / `Handshake` / `Package`), a `font-medium` **weight** title,
  and a qty·total summary. **Same compact size (`py-2`, `text-table-cell`) as line-item
  cards** — containers are set apart by the glyph, heavier ring, weight and summary, NOT
  by a larger title (deliberate: user asked for one uniform card size).
- **Line-item cards** (leaf) — plain items. `bg-card` + `ring-1 ring-line`, `py-2`,
  `text-table-cell` title. Grouped / sub-hire members (desktop `indent="ml-12"`) get a
  small **`ml-3` left inset** so they nest under the container above.
- **Child rows** — kit members / accessories inside a container. `bg-paper-2/40`, no
  ring, `pl-6` — the most recessed tier.

Selection still shows as `ring-2 ring-red` on any tier.

`equipment-tab.tsx` builds the category→group→item row map **once** and renders it in
whichever shell matches the breakpoint (desktop `<table>` in a bordered scroll
container; mobile `<div className="space-y-1.5">`), so the per-row subscriptions aren't
duplicated. Any inline `colSpan` separator/empty-state `<TableRow>`s branch to a plain
`<div>`/`CategoryCardHeading` under `isMobile` (a bare `<tr>` in a `<div>` is invalid
HTML). Tapping a line-item card toggles **selection** (like `ScanItemCard`); edit / move
/ delete live behind a trailing kebab. The reorder ▲▼ are dropped on mobile. There is no
`StickyTable` / frozen-column treatment here anymore. Smoke-tested in
`__tests__/equipment-mobile-cards.smoke.test.tsx`. Allowlisted in the compliance test.
- `app/(app)/test-and-tag/page.tsx` — the *dashboard* summary tables (Overdue /
  Due soon) stay tables, but drop to 2–3 columns below `md` via
  `hidden md:table-cell`. Verified legible at 375px. The main Test & Tag registry
  is a `DataTable` and does get cards.
- Month calendars (`availability`, `booking-calendar`, `range-calendar`) keep
  `grid-cols-7`. Seven columns is the correct rendering of a week, not a
  violation; verified legible at 375px.

## Touch Targets
`min-height: 44px; min-width: 44px` for `.touch-target` on touch devices
(`@media (hover: none) and (pointer: coarse)`). Checkboxes get 24px min size.

Three ways to satisfy the 44px rule, in order of preference:
1. Don't override `Button`'s `size="icon"` (already `size-11` = 44px).
2. Add `.touch-target` — grows the hit box on coarse pointers only, so desktop
   density is untouched. This is what §15 prescribes.
3. Breakpoint restore (`size-11 sm:size-9`) when the element must also be large
   in a narrow desktop window.

`Button`'s `size="sm"` is `h-11 sm:h-9` — 44px on a phone, 36px from `sm:` up.

Component-level mobile overrides (applied when `useIsMobile()` is true):
- **Sidebar menu buttons** (`SidebarMenuButton`): `min-h-11 py-2.5` on mobile (desktop stays compact at `h-8`).
- **Header search**: mobile trigger is `h-11 w-11`; the command palette mobile dialog is full-screen with safe-area padding.

## Hover-reveal controls

Tailwind's `hover:` variant compiles to `@media (hover: hover)`. A control styled
`opacity-0 group-hover:opacity-100` therefore stays at `opacity-0` forever on a
phone — visible nowhere, tappable nowhere. Pair it with
`pointer-coarse:opacity-100`.

Where the reveal is a full-bleed overlay (the crew and account avatar editors,
`absolute inset-0` + scrim), un-hiding it permanently would bury the avatar.
Those collapse to a 44px camera badge in the corner under `pointer-coarse:`
instead.

## Tag Entry & QR Code

### Tag Input (`src/components/ui/asset-tag-input.tsx`)
Three entry paths, all landing on the same `onScan` / `onChange` handlers:
- **Typing** — the host call site's own `onChange` / keydown handling.
- **HID wedge** — a USB/Bluetooth scanner is a keyboard; it types the tag and
  fires Enter, which each call site's existing submit path already handles.
- **Camera** — a `<ScanButton>` rendered beside the field (automatically
  wherever `onScan` is supplied), opening `CameraScannerDialog`.

`className` lands on the **Input**, not the wrapper — call sites style the field
through it. Where the field sits in a `relative` box carrying absolutely
positioned overlays (the warehouse and returns hero search bars), pass
`showScanButton={false}` and place `<ScanButton>` as a flex sibling of that box,
or the button lands underneath the overlays.

QR generation (`qrcode`, `react-qr-code`) and `AssetScanLog` logging are
unaffected.

### Camera barcode scanner (`src/components/scanner/`, `src/lib/barcode/`)

Reads **QR, Micro QR and rMQR**, Data Matrix, Aztec, PDF417 and the common
linear symbologies. Replaces the `html5-qrcode`-based scanner that was removed
for never working reliably on iPhone. Full rationale and the device-verification
checklist: [`docs/designs/barcode-scanner-2d.md`](../docs/designs/barcode-scanner-2d.md).

**One WASM engine on both platforms — never the platform `BarcodeDetector`.**
`micro_qr_code` and `rm_qr_code` are not in the Shape Detection API spec, so
Chrome/Android's ML Kit backend cannot decode them either; and WebKit has never
shipped that API at all, so every browser on iOS needs WASM regardless. A
native-plus-fallback split would mean two decoders with different format
coverage behind one button — which is how the first scanner came to behave
differently on the platform nobody tested.

| Module | Responsibility |
|---|---|
| `src/lib/barcode/formats.ts` | The curated symbology list + tag normalisation. Single source of truth. |
| `src/lib/barcode/decoder.ts` | The one ZXing-C++ WASM decode entry point. |
| `src/lib/barcode/camera.ts` | Constraints, capability probing, ROI, error classification — all pure. |
| `src/hooks/use-camera-scanner.ts` | Camera lifecycle + frame pump. |
| `src/components/scanner/camera-scanner-dialog.tsx` | The full-screen viewport UI. Optional `panel`: live results beside the viewport (under it on a phone, a right-hand column from a tablet up) while it keeps scanning — the warehouse job's smart scanner (FEATUREDOCS/12). Same camera, decoder and iOS rules; never a second camera. |
| `src/components/scanner/scan-button.tsx` | The trigger; the ONE "open camera, hand back a value". |

**White-on-black linear labels need the explicit invert pass.** ZXing's `tryInvert` does not reach
linear symbologies in the shipped build (the Two Toned Code 39 tags are white bars on black), so
`decodeImageData` retries a no-result frame on a luminance-inverted copy. Round-trip tests in
`decoder.test.ts` pin Code 39 and Code 128; don't drop the second pass because `tryInvert` "looks
sufficient".

**Colours, backgrounds and camera light: one fallback read per frame** (`src/lib/barcode/frame-passes.ts`). A
frame neither read reads clean is tried ONE more way, in turn per frame (`decodeImageData(image, turn)`; with no turn,
a one-off caller tries all): *levelled* (the local average subtracted, read with a fixed threshold: light falling off
across a soft label skewed ZXing's per-line threshold, and EAN / UPC / Codabar stopped reading), the same *inverted*,
and the *strongest colour channel* (only when a channel beats brightness 2×: red on green, blue on red are one grey to
the decoder). Worst case is three reads a frame. A retail read (EAN / UPC: a short check digit) is cross-checked against
the levelled read and dropped if they disagree: in uneven light the plain read returned a valid but WRONG number, and a
wrong scan is worse than a no-read. `decoder.test.ts` reads every format in 20 ink / background pairs, clean and as a
camera-like frame (uneven light, noise, soft focus), and allows no wrong value and only the two listed no-reads.
UPC-A / UPC-E read back in their 13-digit GTIN form (`036000291452` → `0036000291452`, `01234565` →
`0012345000065`), and a hand scanner usually sends the 12-digit UPC-A. Every scan lookup therefore reads through
`findByScanTag` (`convex/lib/scanTagRead.ts`): the exact value first, then its other UPC spellings from the pure
`scanTagForms` (`convex/lib/upcTagForms.ts`: 13-digit GTIN ↔ 12-digit UPC-A ↔ 8-digit UPC-E, only for a valid GS1 check
digit, so an ordinary numeric tag grows no lookalikes). Client-side matching uses `sameScanTag` from the same module.
Sites: `scanLookup.resolve`, `returnsLookup`, `scanCard`, `smartScan.lookup`, `{assets,bulkAssets,kits}.getByAssetTag`
(the warehouse page's server actions) and `equipmentAddAvailability.resolveAssetTag`. A write's uniqueness check still
compares the exact tag; never add a third lookup that reads the tag index directly for a scan.

**The decoder binary is self-hosted.** `zxing-wasm` would otherwise fetch ~930
KiB from jsDelivr at first decode — a scanner that opens the camera and silently
never decodes, on flaky warehouse wifi or behind an egress proxy. `pnpm run
wasm:sync` copies it to `public/wasm/` (committed, so `pnpm dev` needs no build
step) and `pnpm run wasm:sync:check` gates staleness in CI.

**⚠️ Five iOS rules, all load-bearing.** Every browser on iOS is WKWebView, so
"works in Chrome on iPhone" and "works in Safari on iPhone" are one question:

1. `getUserMedia` runs **only inside a user gesture** — from the dialog's open
   handler, never a mount effect. Safari rejects a prompt that isn't
   gesture-attributed, and the rejection is indistinguishable from a denial.
2. `playsInline` + `muted` + an **awaited `play()`**, set in JSX *and*
   imperatively on each start (the element is reused across opens). Miss any of
   them and the track is live while the `<video>` paints black.
3. **Never `enumerateDevices` first.** Pre-permission, iOS returns blank labels
   and deviceIds, so "pick the back camera by label" picks nothing. `facingMode:
   { ideal: "environment" }` — `ideal`, never `exact`, which
   `OverconstrainedError`s on any device without a rear camera.
4. **One live capture at a time.** A leaked track blocks the next
   `getUserMedia` app-wide, so `stopStream` runs on every teardown path: close,
   unmount, visibility change, and each early return inside `start()`.
5. **Release on hide, re-acquire on show.** iOS suspends capture when
   backgrounded and never resumes it; holding a dead track means a permanently
   black viewport.

**No torch, no zoom on iOS** — `getCapabilities()` exposes neither and
`applyConstraints({advanced:[{torch:true}]})` is a silent no-op. Both are
feature-detected so the control is *absent* there rather than dead. Same reason
there is no lens selection: the web has no equivalent of
`AVCaptureDevice.minimumFocusDistance`, so a modern iPhone gets the wide camera
(min focus ≈ 10 cm) and we compensate with resolution, not optics.

**Focus, lens and zoom on Android (post-permission only).** The decoder reads a
clean Code 39/128 fine (verified against a rendered label), so "linear codes
don't scan" was optics: soft focus from a single-shot AF mode and a wide/ultra-wide
lens. Once the stream exists, `refineStream` (`use-camera-scanner.ts`) (a) picks the
rear *main* lens from `enumerateDevices` via `pickBackCamera` (skips
ultra/tele/macro/depth; labels are only populated after permission, so rule 3
still holds), then (b) applies `buildTrackTuning`: `focusMode: "continuous"` and
a ~1.8x zoom, clamped to the track's range, so the label can be held beyond
minimum focus distance. Focus/zoom are capability-gated, so they are no-ops on
iOS. Lens picking does apply on iOS (labels populate after permission): it
prefers the plain `Back Camera` over the `Dual`/`Triple` virtual devices and
the ultra-wide. The dialog copy asks for ~20 cm distance, since iOS has no zoom
to compensate for the wide lens's ~10 cm minimum focus.

**The camera plays `capture`, never `success`.** All the decoder knows is that
it read a code; whether that tag means anything is the caller's business, and
the caller plays one of the four verdicts (`success`/`error`/`exception`/`info`)
once it has resolved the value. An earlier version played `success` on decode,
so an unrecognised tag beeped success-then-error — two contradictory answers to
one scan. `capture` is deliberately the shortest and highest tone in the set
(1200 Hz / 35 ms) plus a 25 ms haptic tick, so the pair reads as
tick-then-answer rather than as competing opinions. It is the handheld
scanner's "gun beep", and it's the feedback that matters most in a warehouse
because you're looking at the gear, not the screen. `navigator.vibrate` is
unimplemented on iOS Safari, so the haptic half is a documented no-op there.

**Layout is split explicitly by breakpoint, not by one clever responsive
class.** On a phone the viewport fills the remaining column height (`flex-1`);
on desktop the dialog has no definite height, so the viewport defines its own
with a 4/3 frame. Combining `flex-1` with `aspect-[4/3]` leaves the winner up to
flex-basis resolution — which is how the square reticle once ended up taller
than the short, wide desktop frame it sat in, poking out top and bottom.

The reticle sizes itself with `min(72cqw, 72cqh)` against a
`container-type: size` viewport. That is the CSS spelling of `computeRoi`'s
`min(frameWidth, frameHeight) * ROI_FRACTION`: a square share of the SHORTER
side, so it can never exceed the box in either axis. A plain `min(72%, 340px)`
reads 72% of the WIDTH, which is the bug above.

**The decoded region is a native-resolution centre crop**, sized from the same
`ROI_FRACTION` the on-screen reticle uses — so the box cannot lie about the scan
area. Cropping is both faster than a full frame and better at small codes: the
alternative downscales 1080p, which is exactly what destroys an 11×11-module
Micro QR.

**Testing rule:** a data-shape or option change here needs a round-trip test in
`src/lib/barcode/decoder.test.ts` — encode a real symbol, render it to
`ImageData` the way the pump does, decode it back. The absence of exactly that
test is why "it doesn't work on iOS" could ship. Unit-testing the UI around a
decoder proves nothing about whether it decodes.

### ScanDock and ScanStrip (`src/components/ui/scan-dock.tsx`, `scan-strip.tsx`)
Presentational pieces of the unified scan surface (UX unification §5.7). `ScanDock` is one
input (keyboard wedge, Enter submits) plus the existing `ScanButton` camera trigger, so the
camera still opens from a user gesture through the one WASM engine; it adds the active
target (`Packing into → LX-04 ▾`) and the mode words `Prep as I scan · Check only`.
`ScanStrip` lists the last scans by tone (success with Undo, warning with Run check, error
with Add as internal item, neutral saved on device · syncing). The strip's Undo is the exact
`scanUndo` closure from `announceWarehouseWrite`. The single pipeline that feeds them
(`useDurableScanIntake` → result → `announceWarehouseWrite`) is Phase 3. The legacy
`ScanHistoryStrip` is deleted (Phase 16): its last consumers moved to these.

Three additive props serve the **Scan page** (`/scan`, Phase 16): `ScanDock.cameraContinuous`
(default `true`; `false` passes the existing `continuous` flag through so the camera sheet
closes on a read; since 2026-12-14 the Scan page keeps it live with `ScanLivePanel` instead), `modes={[]}` (no mode row; the page's
`Check · Test & tag` words sit above the dock), and `ScanStripEntry.onSelect` (the row's
text becomes a button — the Scan page re-scans that tag). The Scan page registers
`useScanTarget`, so the bottom-nav Scan lands in its ONE `scan(tag)` pipeline (the same one
the dock's wedge and camera, a Last scans row tap and the `?tag=` deep link use) — no
second camera or decoder, and the camera still opens only from the tap.

### Scan Lookup (`convex/scanLookup.ts`, `resolve` query — formerly `src/server/scan-lookup.ts`)
Resolves barcode value to entity URL:
1. Check `Asset` by `assetTag` → `/assets/registry/{id}`
2. Check `Kit` by `assetTag` → `/kits/{id}`
3. Check `BulkAsset` by `assetTag` → `/assets/registry/{id}`
4. Check `TestTagAsset` by `testTagId` → `/test-and-tag/{id}`

**Scan page cards (Phase 16, spec §9i).** The same module serves the Scan page's result
card: `checkCard` (warehouse read) and `testCard` (testTag read, + the resolved test
profile), both `{ orgId, value }` with no clock in the args, built by `convex/lib/scanCard.ts`.
The same order resolves the tag, but a test tag linked to a serialised asset reaches THAT
asset, so `AURA-01` and `TT-0412` open the same card. `kind` is
`asset | kit | bulk | ttOnly | unknown`; an asset carries Where (location), On job (the
most committed active unit — out > packed > to pick — with `backAt` = the job's end),
Last check (the newest group sharing a `performedAt`, from a bounded 50-row read, with
`truncated`), the model's check-item count and its Last T&T row. Every read on a global
index is org re-checked (a foreign location / project / line / model / T&T row is never
returned). The job lookup (`unitsFor` / `activityFromUnits`) moved to
`convex/lib/scanActivity.ts`, shared with `resolve`. Both card reads are SAFE_TAG-gated
the same way as `resolve` (one `safeTag` helper).

### QR Code Generation
`src/components/assets/asset-qr-code.tsx` — generates and prints QR codes encoding asset tag value.

## Full-screen mobile dialogs
Dialogs that benefit from edge-to-edge space on phones switch to a full-screen
sheet when `useIsMobile()` is true: `h-[100dvh] max-h-[100dvh] w-full max-w-full
rounded-none border-0` plus `env(safe-area-inset-*)` padding. Examples:
`CommandSearch` dialog and the task sheet in `tasks-notes/task-sheet.tsx`.

`FormSheet` (every create / edit sheet) is the exception: on a phone it is a bottom sheet whose top stops
`max(0.75rem, safe-area-inset-top + 0.5rem)` from the screen edge (never under the notch / status bar), and on
open it focuses the sheet itself rather than its first field, so iOS never raises the keyboard over a form the
operator hasn't read yet (`ProjectFields` likewise skips its name autofocus on a phone). Mobile audit 2026-12-13.

**Swipe down to dismiss.** Every bottom sheet swipes away like an iOS sheet: `useSwipeToDismiss`
(`src/hooks/use-swipe-to-dismiss.ts`) is wired into the three primitives — `BottomSheet`, `SheetContent side="bottom"`
and `FormSheet` on a phone — grabbing from the handle and the header (`SheetHeader` joins the zone inside a bottom
`SheetContent`). Thresholds: 25% of the sheet's height (at most 140px) or a flick over 0.5px/ms; upward drags
rubber-band; a drag that starts on a control is a tap. `SheetContent`'s swipe presses its own Close, and `FormSheet`'s
goes through `requestClose`, so unsaved changes spring back and ask. A new bottom sheet built on these gets it for
free; never hand-roll a bottom panel.

**Swipe from the body, too (2026-12-14).** On touch the WHOLE panel drags, not just the header: once the finger moves
8px toward dismiss, and only when nothing under it would scroll instead (a down swipe needs every scroller between the
finger and the sheet at its top; the hook's `swipeIsFree`). It may start on a row or button (a still tap is still a
tap; the click a drag ends on is swallowed), never in a text field, select, slider, or anything marked
`data-no-swipe`. Side drawers (`SheetContent side="left" | "right"`, incl. the mobile sidebar and the full-width
right sheets on a phone) swipe toward their own edge with the same thresholds (no horizontal scroller in the way).

**Other phone gestures.** Tapping the bottom-nav tab you are already on scrolls the page (`[data-slot=app-main]`) to
the top (`scrollMainToTop`, `mobile-nav.tsx`). The installed iOS app (`navigator.standalone`) has no browser back
swipe, so `EdgeSwipeBack` (`src/components/layout/edge-swipe-back.tsx`, mounted in `(app)/layout.tsx`) adds one:
a swipe right from the left 24px goes `router.back()` past 80px or a flick, with a chevron that follows the finger.
It never runs in a browser tab or on Android (both have their own back gesture) and never while a modal is open.
Controls carry `touch-action: manipulation` (`globals.css`), so a fast second tap never double-tap zooms; the tab
bar has no long-press link preview.

**Tested as real touch.** `e2e/harness-mobile-gestures.spec.ts` (seeded harness, iPhone 12 viewport on Chromium) plays
every gesture above through CDP `Input.dispatchTouchEvent`, the browser's own touch pipeline, so passive listeners,
native scrolling and `preventDefault` behave as on a device; it records a video per test locally (CI keeps them on
failure). It runs with `--disable-features=OverscrollHistoryNavigation`, because desktop Chromium turns any horizontal
touch swipe into history back, which phones never do. A swipe's lifted finger swallows only a TRUSTED click: the
dismiss of a `SheetContent` is itself a programmatic click on its Close, which must go through (the first version
swallowed it, so bottom and side `SheetContent` sheets never closed on a body swipe).

## One phone breakpoint (D68) and the tablet rail (D67)

Phone is `max-width: 799px`; Tailwind's `md` is moved to 800px (`--breakpoint-md` in `globals.css`), so every `md:` class and `useIsMobile()` agree. The constants live in `src/lib/breakpoints.ts` (`PHONE_MAX` 799, `TABLET_MAX` 1023, `DESKTOP_MEDIA_QUERY` for JS) and `breakpoints.test.ts` fails on a hard-coded 767/768. An iPad in portrait (820/834px) is therefore a TABLET (owner decision 2026-12-13, option B of the mobile audit; it was the phone layout under D68's 859): the rail, two columns, the top-bar ⌘K search; an iPad mini (744px) keeps the phone layout. In the rail range a list column that doesn't fit beside the rail sets `hideOnTablet` (below `lg`), and the Schedule's label column is 240px so a week fits at 820px. Every text field is 16px on a touch screen (`(hover: none) and (pointer: coarse)` in `globals.css`), so iOS never zooms on focus where the desktop toolbars use 14px. At 800-1023px the sidebar is an automatic 72px icon rail (flyouts carry every sub-page), and so is any touch screen up to 1279px (`(pointer: coarse)`: an iPad in landscape), through the `rail:` custom variant in `globals.css` and `RAIL_MEDIA_QUERY` in `breakpoints.ts` (`TOUCH_RAIL_MAX` 1279); `⌘B` is a no-op there and collapses to the rail otherwise. The phone dock (`PinnedAboveBottomNav`) is capped at 560px and centred from `sm` (an iPad in portrait, a phone on its side). The phone day strips (Schedule Jobs / Gear, crew planner) are ONE `DayChips` (`src/components/ui/day-chips.tsx`).

## Warehouse phone pack mode (UX Phase 3, §9.4)

The warehouse job page is the same page on a phone, not a second app. Rows are the phone `LineRow` (62 px);
a row tap opens `JobRowSheet` (`src/components/warehouse/job/job-row-sheet.tsx`, a `BottomSheet`): status and
case, tags and count, the accessories first (each with its own `Pack` / `Verify` action), a tick action and the
row's menu under ⋯. The ticked-row verbs live in `StageActionBar`, which on a phone is portaled to `<body>` and
pinned above the bottom nav through `PinnedAboveBottomNav` (the dock `BulkBar` uses; the portal is
load-bearing, see that component). The dock publishes its height (`--pinned-dock-h`) and the shell's `main` adds it
to its phone bottom padding, so the last row of any page scrolls clear of a pinned bar. Controls are ≥ 44 px. The scan dock and result strip are the same
components as desktop; the camera scanner rules above are unchanged. Not yet in the sheet: `Pack into` case
chips and unit chips. The scan sheet's "Remember for the next n" is in memory per job, never `localStorage`.
