# Mobile audit — iPhone and iPad

**Date:** 2026-12-13 · **Policy:** [`POLICY.md`](../../POLICY.md) · **Profile:** `WEB`
**Evaluated at:** branch `claude/bold-turing-2yx7j7` against a local stack (Postgres 16, self-hosted Convex, `pnpm dev`)
seeded through the public API (`/api/v1/ops/*`, a Full agent key): 6 jobs across every phase, 53 assets, 12 models,
6 crew, 5 clients, services and crew calls.
**Viewports:** iPhone 15 Pro (393×852, touch), iPad portrait (820×1180, touch), iPad landscape (1180×820, touch).
**Against:** DESIGN.md's owner standard ("a surface answers, it never dumps"), its Responsive Breakpoints and Viewport
rules, the 11px type floor, the 44px touch target, and iOS behaviour (notch, home indicator, keyboard on focus, input
zoom under 16px).

> **Headline:** the bones held — no page overflowed sideways at 393px, no `NaN` / `undefined` anywhere, every input
> is 16px on a phone, the bottom nav, top bar and sheets respect the safe areas. **Seventeen things failed. This PR
> fixes all seventeen** (see "Findings"); two of them were real server bugs the seeding surfaced (API creates 500'd,
> API-created records dated 1970).

## Method

`shoot.js` (Playwright, the pre-installed Chromium, `hasTouch`) signed in as an Owner and visited **41 surfaces** per
viewport: every list and hub, every tab of a job (two jobs), the job edit sheet and the new-job wizard, a record of each
kind, the warehouse floor and job page, returns, Scan, Test & tag, Maintenance, Settings (index, General, Team),
Notifications, My tasks, Activity, Account. Long pages were scrolled inside their own scroller and shot again
(`-s1…s3`). On each surface the probe measured:

| Check | What it measured | Rule |
|---|---|---|
| Sideways overflow | document or any element wider than the viewport | nothing scrolls sideways |
| Touch targets | visible buttons / links under 44×44 on a coarse pointer, minus `.tap-area` | 44px (DESIGN.md "Phone") |
| Type floor | visible text under 11px | 11px |
| Input zoom | a focusable text input under 16px on a phone | 16px, or iOS zooms on focus |
| Broken output | `NaN`, `undefined`, `null`, `Invalid Date` in the page text | each fact in words |

Overlays were driven by hand-written steps: the More sheet, a list row's ⋯ sheet, the Equipment row editor sheet, the
job header ⋯, the edit sheet. Every finding was then confirmed by eye on the screenshot, fixed, and re-shot.

## Findings

| # | Where | Finding | Fixed by |
|---|---|---|---|
| F1 | Job, every tab but Overview (phone) | Below `lg` the job context (Readiness, Schedule, Location, Team, Activity) stacked under the tab content on every tab, a second copy of what Overview says, and left a blank band before the content. | `JobContextRail` renders nothing on a phone; the drawer rail starts at `md` (860px) instead of `lg`. The unused stacked `ProjectContextRail` export is deleted. Tighter tab spacing on a phone. |
| F2 | API / MCP `clientWrites.createNative`, `projectWrites.createNative` | Every create through the dispatcher 500'd: Zod 4 throws on `.partial()` of a refined object, and the dispatcher's arg pre-check called it. | The pre-check rebuilds a plain object from `.shape` before `.partial()`. `dispatcher.test.ts` drives both creates to 201. |
| F3 | Clients, Assets (created over the API) | Printed `Created 1 Jan 1970`: `createNative` trusted a caller to send `createdAt`. | `createNative` stamps `createdAt` / `updatedAt` server-side when absent; the client audit row uses the stamped value. |
| F4 | Activity (phone) | Each card printed every column — entity type, actor, a truncated summary, justification — in Title Case; the page title was `Activity Log`. | A phone card is the event (full summary), its actor only when it is an agent, and its time; the page says `Activity`. |
| F5 | New job wizard (phone) | The pinned `Next` bar packed its buttons to the left half of the screen. | The phone bar fills the row; the primary takes the free width. |
| F6 | Every `FormSheet` (phone) | The sheet ran under the status bar / notch, and opening it focused the first field, so iOS raised the keyboard over a form not yet read. | The phone sheet stops at `max(0.75rem, safe-area-inset-top + 0.5rem)`; on open it focuses itself, and `ProjectFields` skips its name autofocus on a phone. |
| F7 | Shell (iPad landscape, 1180px) | The full 220px sidebar left the job tables too narrow (Disc./Total pushed to the edge). | Touch screens up to 1279px get the 72px rail: one `rail:` custom variant (`globals.css`) and `RAIL_MEDIA_QUERY` (`breakpoints.ts`). |
| F8 | Job › Equipment (any touch screen) | `+ Discount` was forced visible on a coarse pointer, and hung in a zero-height slot, so it printed under every row and over the row below. | Not rendered on a coarse pointer; a touch user sets a discount in the row's Edit (which holds the field). |
| F9 | Scan (phone) | Before anything was scanned, a pinned bar held a lone `Scan` button: a third Scan beside the bottom nav's and the dock's camera button, floating over a dark band. | The phone bar appears only once there is something to save. |
| F10 | Crew planner (phone and desktop) | A call with a start but no end printed `22:00–—`. | `callTimes` prints `From 22:00` / `Until 18:00`; a test pins all four shapes. |
| F11 | Schedule Jobs, Schedule Gear, crew planner (phone) | Three hand-rolled day strips had drifted: bordered + mono `1 job` on the Schedule, filled + sans with a `—` on the planner. | One `DayChips` (`src/components/ui/day-chips.tsx`): outlined when chosen, sans tabular word, blank (same height) when there is nothing to say. |
| F12 | More sheet (phone) | The 36px avatar overflowed the item's fixed 20px icon slot and covered the first letters of the user's name and the `Owner · Org ▾` line (seen in the audit and reported from the live app on an iPhone). | `BottomSheetItem`'s icon slot is a minimum, not a fixed size. |
| F13 | Equipment row editor sheet (phone) | The ⋯ sat alone on its own row above Quantity, and took focus on open (a red ring), then the focused sheet drew a red outline. | `BottomSheet` takes a `titleAction` (the ⋯ sits in the title row); the row sheet focuses itself on open; the sheet has no focus outline. |
| F14 | Every pinned phone bar on an iPad in portrait (820px) | `+ New job`, `+ Add line`, `Prep ▾`, the BulkBar ran edge to edge, 800px of red. | `PinnedAboveBottomNav` is capped at 560px and centred from `sm`: one change for every dock. |
| F15 | Job › Equipment `Find a line` (iPad portrait) | Dropped to 14px and 32px tall at `sm`, so the phone layout on an iPad zoomed on focus and the box was under the touch target. | 16px and 44px below `md` (the phone breakpoint), 14px / 32px from `md`. A grep finds no other input stepping its size down at `sm`. |
| F16 | Every bottom sheet (phone) | Reported from the live app: a sheet had a grab handle but dragging it down did not dismiss it. No sheet in the app could be swiped away. | One `useSwipeToDismiss` hook (`src/hooks/`), wired into all three bottom-sheet primitives, grabbing from the handle AND the header: `BottomSheet` (More, every `ActionMenu` on a phone, the row sheets), `SheetContent side="bottom"` (it gains a handle; crew, logistics, schedule and task sheets) and `FormSheet` on a phone. The sheet follows the finger and dismisses past 25% of its height (at most 140px) or on a flick over 0.5px/ms; an upward drag rubber-bands; a drag that starts on a control is that control's tap. A form with unsaved changes springs back and asks `Discard your changes?`. Driven in Chromium (short drag stays, long drag and flick close, dirty form asks) and in jsdom. |
| F17 | iPad in portrait (820 / 834px), every page | The phone layout on a 10–11" screen: one column, a bottom nav and a pinned red bar on a surface built for two columns and the rail. **Owner decision (option B):** an iPad in portrait is a tablet. | `PHONE_MAX` 859 → 799 (`md` = 800px, one constant, D68 superseded); an iPad mini (744px) keeps the phone layout. The tables that no longer fit beside the rail drop a secondary column below `lg` (`FactColumn.hideOnTablet`: Jobs `Type`; Assets `Serial`, `Condition`, `Next due`, `On job`; Crew `Phone`; Activity `Entity Type`), the list title cell narrows to 128px below `lg`, and the Schedule's label column is 240px so a week fits (688 of 698px). The desktop toolbars' 14px search boxes would make iOS zoom on focus, so every text field is 16px on a touch screen (`globals.css`). Re-shot every surface at 820 and 834px: no sideways overflow, no table wider than its frame, no field under 16px. Shipped: `ipad-portrait-b-shipped.jpg`. |

Before / after ([`2026-12-13-mobile-audit/`](./2026-12-13-mobile-audit/)): F1 `f1-job-tab-phone.jpg`, F4
`f4-activity-phone.jpg`, F7/F8 `f7-f8-equipment-ipad-landscape.jpg`, F9 `f9-scan-phone.jpg`, F11
`f11-schedule-phone.jpg`, F12 `f12-more-sheet-phone.jpg`, F14 `f14-jobs-ipad-portrait.jpg` (taken before F17: the cap now serves an iPad mini and a phone on its side), F17 `ipad-portrait-b-shipped.jpg` (the option pair the owner chose from: `ipad-portrait-options/`).

**Every sheet checked for F12 and F16:** the app has three bottom-sheet primitives and no hand-rolled one (a grep for
`slide-in-from-bottom` outside `src/components/ui/` finds none). `ActionMenu`'s phone sheet is `BottomSheetItem`, so
it inherits the icon-slot fix; no other sheet puts an avatar in an icon slot. The vaul `Drawer` has no consumers.

**Follow-up, 2026-12-15 (owner report): Home count rows.** On a phone, Out now and Waiting on printed each count
right-aligned in its own 40px gutter, centred against a two-line label, so `2` floated away from `offers with no
answer`. `CompactRow` now leads the first line of words with the count, in the same line box and in its tone
(`2 offers with no answer`), with the fact under it on the same left edge (`home-count-rows.jpg`, before | after). The
sweep found no other count in a gutter column: list quantities are the `LineRow` right-hand fact by design, `Stat`
stacks its figure over its label, and the label/value `dl`s (call sheet, schedule sheets) carry words, not counts. The
reported clipped heading did not reproduce at 375, 393 or 820px: the top bar pads `env(safe-area-inset-top)`, and a
heading under it is only ever one scrolled past.

**Follow-up, 2026-12-15 (owner report): faded header icons.** The phone top bar's search, Mira and bell were `muted`
next to an `ink` title and ⋯, and the bell's `0` was also at 50% opacity, so the right side read as faded. All three are
now `ink`; a phone hides the bell's count at zero (`header-icons.jpg`, before | after). The only other muted glyph in a
phone header is the job page's lock, a quiet status marker kept on purpose; record heads' ⋯ was already `ink`.

**Follow-up 2, 2026-12-16 (owner, iPhone home-screen app): the header still read soft.** After the colour fix the title
and icons still looked faded beside the page heading. The bar was `bg-paper/80 backdrop-blur-md`; iOS WebKit draws a
`backdrop-filter` element as its own composited layer and its text and glyphs render softer. On a phone `<main>` is its
own scroller under the bar, so nothing ever passes behind it: the phone bar is now opaque with no blur (desktop keeps
the frosted bar). It was the only `backdrop-filter` in the phone chrome (the lightbox overlay aside). Not verifiable in
this sandbox's Chromium, which shows no difference; it needs a check on the iPhone.

## Checked and passing (no change)

- **Sideways overflow:** the document never scrolls sideways (`scrollWidth − clientWidth` = 0) on any of the 41
  surfaces at 393px or 820px. What does run past the edge is deliberate: the tab, segment and day strips scroll.
- **Broken output:** no `NaN`, `undefined`, `null` or `Invalid Date` anywhere.
- **Input zoom:** after F15 and F17, every focusable text input is 16px on a phone and on any touch screen (iPad portrait and landscape). The probe's
  remaining hits (the job `Type` select, `Rows per page`) are the Radix hidden native `<select>` and a button
  trigger, not fields iOS zooms.
- **Safe areas:** `viewport-fit: cover`; the bottom nav, top bar, bottom sheets and pinned dock pad with `env()`.
- **Filter rows:** the horizontally scrolling filter words already fade at the clip edge (`SCROLL_CLIP_FADE`).
- **Phone header:** every record publishes one identity line and one ⋯ to the top bar; no page shows a second ⋯.
- **Row menus:** `ActionMenu` is a 48px bottom sheet on a phone, danger last and red, with a confirm.
- **`/scan` lights Warehouse in the bottom nav:** correct — Scan is a Warehouse sub-page in `NAV`, the same as the
  sidebar; the raised Scan circle is a button (it opens the camera), not a route.
- **Crew planner week on a Sunday:** shows the coming week because the org's week start and timezone (Australia) put
  "today" on Monday; not a bug.

## Known and left on purpose

- **The job header's gap above the tabs on iPad / desktop** is the standard 24px section spacing; `Set status` sits
  right-aligned under the progress line, which makes it look larger than it is.
- **Asset top bar showing a raw id** in the first shots was an artefact of the seed's short custom ids (`isIdSegment`
  needs ≥ 20 characters); real ids never print.
