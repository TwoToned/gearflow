# UI Component Library

> _Owner: Jayden Nawotka · Last reviewed: 2026-07-23 (review quarterly — POLICY.md R-5.5)_

## Critical Convention: overlay primitives are **Radix**, compose with `asChild`
After the RVLT rebrand, every overlay primitive in `src/components/ui/` —
`Dialog`, `Sheet`, `DropdownMenu`, `Popover`, `Select`, `Tooltip` — is built on
**Radix** (`@radix-ui/react-*`). Compose triggers with Radix's `asChild` prop
(NOT Base UI's `render`):
```tsx
<DialogTrigger asChild><Button variant="line">Open Dialog</Button></DialogTrigger>
<DropdownMenuTrigger asChild><Button size="sm">Menu</Button></DropdownMenuTrigger>
```
`@base-ui/react` is still installed but is used **only for the utility helpers**
`mergeProps` / `useRender` (in `breadcrumb.tsx`, `sidebar.tsx`) — never for
overlays.

### ⚠️ NEVER nest a Base UI overlay inside a Radix modal Dialog
A Radix modal `Dialog` sets `pointer-events: none` on `document.body` and only
re-enables it on its own DismissableLayer stack. A Base UI popover/menu/select
portals to `<body>` as a sibling and therefore inherits that lock — **every click
inside it is silently swallowed**. This was the root cause of the "can't click
crew / models / supplier-create in any form" bug (the pickers are used inside
Dialogs everywhere). The fix: keep these pickers on Radix Popover so the popup
lives in the same layer stack as the dialog. `combobox-picker.tsx` carries a
banner comment warning not to revert it to `@base-ui/react/popover`.

## Key Custom Components
- **Record-card kit** (`src/components/ui/record-cards/`, 2026-12-11) — the ONE set of card pieces every card surface is built from (Home, the job Overview / Finance / Logistics tabs, every record page): `RecordCard` (`default` · `lead` · `inset`, `flush` for edge-to-edge rows), `CardStack`, `CardLabel`, `CardTitle`, `CardHeadline` (`t-card-headline`, 22px), `CardFigure` (`t-card-figure`, 28px), `CardDetail`, `CardWithVerbs`, `NoticeCard`, `CardTextButton` / `CardTextLink`, `CardFold` (`card.tsx`); `ChecksCard` / `CheckRow` (`checks.tsx`); `FactGrid` / `FactCard` (`facts.tsx`); `StageStrip` (`stage-strip.tsx`). The scale is set there once (DESIGN.md "Record cards, one size smaller"): never hand-set a card's padding, border, headline or figure size on a page. Smoke test: `src/components/ui/__tests__/record-cards.smoke.test.tsx`.
- **ComboboxPicker / MultiComboboxPicker** (`src/components/ui/combobox-picker.tsx`) — Searchable single/multi select with `creatable` mode and an optional `onCreateNew` action. Built on **Radix** Popover (see the dialog-nesting warning above) — used inside Dialogs across services (crew), add-asset (models), sub-hire (supplier create), project wizard, etc. This is the **only** combobox primitive (R-8.7.2) — a second, zero-usage `combobox.tsx` (Command+Popover, plus its `command.tsx`/`cmdk` dependency) was deleted in the 2026-07-23 hygiene pass rather than kept "for later."
- **Panel** (`src/components/ui/card.tsx`) — the lighter-weight surface (`cva`, 1px `border-line` vs `Card`'s 2px `border-border`) for stat tiles and standalone content sections that don't need the full `Card`/`CardHeader`/`CardContent` structure. `padding="responsive"` adds the `sm:p-6` step used on detail-page tab panels; omit for the plain `p-5` stat-tile variant.
- **SmartFormActions / SmartFormPreviewPill** (`src/components/ui/smart-form.tsx`) — round out the `SmartFormLayout` family: `SmartFormActions` is the trailing divider-topped Cancel/Submit row every entity form ends with; `SmartFormPreviewPill` is the small type/category meta pill shown under the entity name in a `SmartFormPreview` card.
- **SearchInput** (`src/components/ui/input.tsx`) — leading-icon search box for list-toolbar search fields (`ProjectBoard`, `AssetGallery`). Owns its own `relative` wrapper; size the parent slot around it (e.g. `<div className="max-w-xs flex-1"><SearchInput .../></div>`).
- **NativeSelect** (`src/components/ui/select.tsx`) — plain `<select>` for spots that can't use the Radix `Select` (registered fields, simple status pickers). `variant="default"` matches the RVLT Input recipe; `variant="compact"` preserves the pre-rebrand shadcn recipe still used by a handful of settings/dialog selects.
- **AssetTagInput** (`src/components/ui/asset-tag-input.tsx`) — Plain text input for entering asset/test tags. Drop-in replacement for the removed `ScanInput`; the in-app camera scanner was deleted (it never worked on iPhone). Manual typing and external HID barcode wedges (which act like a keyboard) still work everywhere. Accepts and ignores the old camera-only props (`onScan`/`scannerTitle`/`showScanButton`/`continuous`) for compatibility.
- **DataTable** (`src/components/ui/data-table.tsx`) — Shared table with server-side pagination, sorting, column visibility, enum filters
- **DynamicIcon** (`src/components/ui/dynamic-icon.tsx`) — Renders Lucide icon by string name
- **TagInput** (`src/components/ui/tag-input.tsx`) — Tag/chip input with autocomplete from org-wide suggestions. Suggestion dropdown is a **Radix** Popover (was a raw `document.body` portal that broke inside Dialogs — see the dialog-nesting warning above).
- **UserAvatar** (`src/components/ui/user-avatar.tsx`) — Avatar with image + initials fallback
- **MediaUploader** (`src/components/media/media-uploader.tsx`) — Bulk upload + primary marking (manual drag-to-reorder removed; `@dnd-kit` dropped)
- **MediaThumbnail** (`src/components/media/media-thumbnail.tsx`) — Image with fallback placeholder
- **AddressInput** (`src/components/ui/address-input.tsx`) — Text input with Google Places API (New) autocomplete. Shows suggestions as user types (debounced 300ms, min 3 chars). On selection, fires `onPlaceSelect` with lat/lng. Freeform text clears coordinates. Shows teal MapPin icon when geocoded. Use with `Controller` from React Hook Form.
- **AddressMap** (`src/components/ui/address-map.tsx`) — Google Maps via `@vis.gl/react-google-maps` with teal `AdvancedMarker`. Dynamic import (no SSR). Built-in dark/light mode via `colorScheme`. Shows "Get Directions" link (Google Maps / Apple Maps). Props: `latitude`, `longitude`, `address`, `label`, `height`, `zoom`, `interactive`, `showDirectionsLink`.
- **AddressDisplay** (`src/components/ui/address-display.tsx`) — Conditional wrapper: renders `AddressMap` if coordinates exist, plain text if only address, nothing if empty. Use on all detail pages. Props: `address`, `latitude`, `longitude`, `label`, `compact` (150px non-interactive map for cards).
- **Skeletons** (`src/components/ui/skeleton.tsx`) — design-system shimmer placeholders. Base `Skeleton` plus shape presets `TableSkeleton`, `CardSkeleton`, `DetailPageSkeleton`, `FormSkeleton`, `ListPageSkeleton`. **Prefer these over bare "Loading…" text or ad-hoc `animate-pulse` divs** when a page's shape is known: form/edit pages use `FormSkeleton`, list pages `ListPageSkeleton`, detail pages `DetailPageSkeleton`. Match the page's own layout — e.g. the mobile runsheet uses shape-appropriate `Skeleton` blocks rather than the (card-grid) `DetailPageSkeleton`.

## Providers
- **BrandingProvider** (`src/components/providers/branding-provider.tsx`) — applies per-org primary-color palette overrides.
- **MiraContextProvider** (`src/components/providers/mira-context-provider.tsx`) — lightweight client context for Mira (AI assistant) state (`open`, `pageContext`); `useMira()` reads it (returns `null` if unmounted). Mounted in the app layout inside `BrandingProvider`. Kept trivial so it never blocks paint — defer the heavy assistant UI at its own mount point rather than wrapping the app in an `ssr:false` dynamic boundary (which would drop SSR for the whole subtree).

## Layout Primitives

Shared layout components live in `src/components/layout/page-layouts.tsx`:

- **ListPageLayout** / **FormPageLayout** / **DetailPageLayout** — page-level shells (header + content).
- **SettingsCard** (`children`, `className?`) — the surface-ringed card wrapper (`rounded-lg bg-bg-surface p-5 surface-ring sm:p-6`) used to group settings/admin page sections; `FormPageLayout` is built on it. Single source of truth for that style (POLICY.md R-8.7.3) — never hand-write the class string, use `<SettingsCard>` instead, passing `className` for any extra layout classes (e.g. `flex items-center justify-between`).
- **DetailLayout** + **DetailMain** — the two-column body of a detail page: a flexible main column beside the page's own side column (the job's `JobContextRail`, md and up). `DetailSidebar` (the 340px stacking sidebar) is gone: its last consumer, the job's stacked context, no longer renders on a phone (mobile audit 2026-12-13).
- **SidebarSection** (`title`, `divider?`) — one block of a detail page's side column: a `SectionHeader` plus content with a bottom divider. Pass `divider={false}` on the last section to drop the trailing rule.
- **SectionHeader** — teal overline label chip.

Motion components in `src/components/ui/motion.tsx` (`FadeIn`, `StaggerList`, `StaggerItem`, `AnimatedNumber`, `SurfaceLift`, `TabFade`) read the OS reduced-motion preference from a shared **ReducedMotionProvider** context (mounted once in the root layout) rather than each calling `useReducedMotion()` independently.

## Dialog vs Sheet
- **Dialog**: Centered modal. Full-screen on mobile with safe area padding via `style` prop
- **Sheet**: Side drawer (sidebar). Safe area padding merged into `SheetContent` via extracted `style` prop

### Overflow: modals scroll by default — don't spill off-screen
`DialogContent` and `SheetContent` both cap their height and scroll internally out
of the box, so tall forms never overflow past the viewport (the old bug: content
ran off the top/bottom with no scrollbar, forcing users to zoom out).
- `DialogContent` (centered): `max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain`
- `SheetContent` base: `overflow-y-auto overscroll-contain`; `top`/`bottom` variants also cap at `max-h-[calc(100dvh-2rem)]` (`left`/`right` are already `h-full`)
- Uses `dvh` (dynamic viewport height) so mobile browser chrome doesn't clip the modal.
- Per-dialog overrides still win via `tailwind-merge`: pass your own `max-h-*` /
  `overflow-*` in the `className` (e.g. `flex flex-col` + inner scroll region, or the
  full-screen mobile `h-[100dvh]` pattern) and it replaces the default cleanly.

## Base UI Gotchas
- Checkbox uses `indeterminate` boolean prop, not string value
- SelectValue can't resolve text from portal-rendered items — pass explicit label children
- DropdownMenuLabel must be inside DropdownMenuGroup
- Use `onMouseDown` with `preventDefault` (not `onClick`) for buttons inside popovers
- No `AlertDialog` component — use `Dialog` with confirm/cancel buttons instead

## RVLT-wide primitives (rvlt-designlanguage v1.2.0, 2026-10-19)
- **`Kbd`** (`src/components/ui/kbd.tsx`) — the one key-cap spec shared with Binder and the
  `@rvlt/flow-theme` registry: Geist Mono **11px**, `text-muted` on `bg-paper-2`, `1px` `border-line-2`
  with a `2px` bottom edge, `rounded-[5px]`. Replaces the old version whose `bg-bg-inset`/`text-fg-3`
  classes resolved to no token.
- **`FeaturePatch`** sticker edge is the fixed `--patch-border` token (`#FFFDF8`, `border-patch-border`)
  — the same die-cut cream as the sticker pack, not the `--cream` text colour.
- **Page titles** use the `.t-page-title` composite (Archivo 24px / 800 / -0.02em) — `PageHeader` and
  every page `h1`. `.t-title` (20px / 700) stays for dialog, card and section titles.


## UX unification row primitives (Phase 1a, 2026-11)
Spec: `docs/designs/ux-unification-2026-10.md` §5.1–§5.4; shared types in `src/lib/primitives/types.ts`.
- **`LineRow` / `LineRowList`** (`ui/line-row.tsx`) — table row on desktop, 60-64px card on phone; `useRowSelection(visibleIds)` (`src/lib/primitives/use-row-selection.ts`, shift-range in DOM order) feeds the select-page header box. Fact formatting in `src/lib/primitives/facts.ts` (blank money prints `—`, never `$0`). A `FactColumn` with `hideOnTablet` drops below `lg` (the 72px-rail range, an iPad in portrait), for a secondary fact only, never the money or the status (Jobs `Type`; Assets `Serial`, `Condition`, `Next due`, `On job`; Crew `Phone`).
- **`ActionMenu`** (`ui/action-menu.tsx`) — dropdown / `BottomSheet` (`ui/bottom-sheet.tsx`, Radix Sheet, not vaul) from an `ActionMenuSpec`; builders in `src/lib/row-actions/` (`buildGearLineActions`). Replaced `RowActionsMenu`. `ConfirmActionMenuItem` is legacy.
- **`StatusWord`** (`ui/status-word.tsx`, D91) — dot + word; `gearStageValue(stage)`; `StatusIndicator`'s dot variant delegates to it, its pill variant is deprecated.
- **`StageFilter`** (`ui/stage-filter.tsx`) — controlled underlined-word counts; `clearable` opt-in.
- **`StateGlyphIcon` / `StateGlyphs`** (`ui/state-glyph.tsx`) — 18px glyphs with tooltips.
- Surfaces adopt these in later phases (Equipment 2a, warehouse 3, lists 6); the Equipment tab does not use them yet.
- **Integration slots on `LineRowList` / `ListPage` (UX mockup fidelity):** `leadColumn` (`LeadColumn`: header, cell, sortKey) is a real
  desktop column before the title; a child row calls the same `cell`, and section heads / chip rows / link rows widen by one.
  `expansion` (`RowExpansion`) is a controlled `open` set with `onChange`, or a `defaultOpen`, for every expandable row.
  `LineRowData.subtitle` is a `ReactNode` (`subtitleOnPhone` drops it on desktop when it only repeats a column); `actioned` opts a non-accessory child into its own select box and ⋯ (`lead` and
  `titleNode` fill the avatar and node title). The phone card shows `row.status` as a `StatusWord` above the right-side fact.
  `DetailHeader` `editAsPrimary` renders `Edit` as the red primary (People records); the job page keeps its in-page compact phone
  head (`phone`) while other records publish `phoneIdentity` to the shell top bar. The Finance hub's `+ New ▾` is a `ListPage`
  menu primary (`buildFinanceNewMenu`), and the Timesheets totals are `ListPage`'s `footer` line.
  The count footer (`ListFooter`) prints the range only once there is a second page (`38 jobs · 1–25`, but `3 jobs`); the
  phone's last batch is `Show 5 more`, never `· 0 left`.
  An empty non-All segment while All has rows reads `Nothing in Expired` with `Show all quotes` (`emptySegmentOf`), never the
  first-run `No quotes yet`; a list's own `segmentEmpty` copy still wins, and a search or filter still says nothing matches.
  On a phone the toolbar is two lines: search, then the scrolling filter words with Views pinned at their end.
  **`LineRowData.kind: "text"`** is a quiet full-width words row (an Equipment text line): it short-circuits before the normal row
  like a `link` row, renders no box, facts, cells, kind tag, flags or children, and is never in `visibleRowIds`. It uses `title`
  (the words, which wrap), `titleNode` (the desktop inline editor), `menu` and `onOpen` (the phone tap), stays sortable through
  `wrapRow` / `dragHandle`, and at depth 1 hangs off the group's rails with an empty box slot, like a member. A category's own subtitle rides the existing
  `LineRowSectionData.subtitle`. See [10-projects](./10-projects.md#equipment-tab-text-lines-and-category-subtitles).
- **Job › Logistics no longer renders through `LineRowList` (direction A, 2026-12):** its day view is its own day cards (`logistics/day-cards.tsx`, `service-day-row.tsx`) with a controlled open set for the folded crew panels; it still uses `BulkBar`, `ActionMenu`, `StatusWord`, `useRowSelection`, and the Crew view is still a `LineRowList`. See [84-job-logistics.md](./84-job-logistics.md).
