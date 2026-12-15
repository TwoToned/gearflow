# Home — "Out, next, waiting on" (Home B)

> _Owner: Jayden Nawotka · Last reviewed: 2026-12-11 (review quarterly — POLICY.md R-5.5)_

`/dashboard` (the UI says **Home**) is one calm page that answers "what state is the floor in, what goes out
next, and who are we waiting on" (DESIGN.md, "a surface answers, it never dumps"). It replaced the
per-user drag-and-resize widget board (2026-12-11, owner-approved direction B); see "What happened to
the widget board" below. The file keeps its old name so existing links still resolve.

**On the record-card kit, one size smaller (2026-12-11).** The three cards are the shared kit's `RecordCard` with a
15px `CardTitle` (was a 20px display title), Out now's figure is `CardFigure` (28px, was 44px), rows are 14px, the
Next date block is 44–48px, the phone's compact-row figure 18px, and the quiet links are `CardTextLink`. Gaps are
12–16px. Words, reads and gates are unchanged (DESIGN.md "Record cards, one size smaller"); sizes quoted below are
the first ship's.

## The page

`src/app/(app)/dashboard/page.tsx` composes four blocks, top to bottom. Every figure comes from a read
that already existed for the old board, except the footer's returns count (`dashboardActivity.recentReturns`,
new and bounded). The words are ONE pure module, `src/lib/home-words.ts`; every href is ONE table,
`src/lib/dashboard-links.ts`.

1. **Header.** The viewer's date (`Friday 11 December`, `formatWeekdayLongDayMonth`, rendered from the
   browser clock only, `useClientNow`), then ONE headline naming the state of the floor (`homeHeadline`):
   `A quiet floor` or `3 jobs out`, then `, 57 items late back` while anything is late. `+ New job` is the
   only primary. There is no page ⋯ (Warehouse and Add gear are in the shell's nav).
2. **Three cards**, `auto-fit` columns of at least 300px (three across on a desktop, one column on a phone):
   - **Out now** (`home-out-now.tsx`): the jobs live today, the Jobs `out` segment's own total
     (`useNativeFloorJobs`, `projects.listPage` with `pageSize: 1`), linking to `Jobs · Out`; `0 jobs` says
     `Nothing is on a live job today`. Then the **late-returns row**, present only while lines are out past
     their job's end (`dashboardStats.bundle` `overdueReturns`, `n+` when truncated): red, a reason line
     (`Their jobs have ended · 1 closed job still has gear out`, from `overdueClosedJobs`) and
     `Chase returns ›` (`/projects?overdue=1`, the shared overdue rule). Then one muted line,
     `52 of 148 gear items are out of the building` (serialised units out over the Assets page's own
     ROW figure, `assetRows`; absent while nothing is out).
   - **Next** (`home-next.tsx`): the jobs going out in the next three weeks (`NEXT_WINDOW_DAYS` = 21) from
     `dashboardLists.upcoming` (quoted and booked, soonest first, one past `HOME_UPCOMING_LIMIT`), at most
     four (`NEXT_ROWS`) as dated rows: a `31 Dec` block, the name, `Thu, 31 Dec – Fri, 1 Jan · Quoted`. The
     tail line is `Nothing else in the next 3 weeks.`, `n more in the next 3 weeks.` (`n+` when the read was
     cut with every row still inside the window) or `Nothing goes out in the next 3 weeks.`, then
     `Schedule ›` (`/availability`).
   - **Waiting on** (`home-waiting-on.tsx`, `waitingOnRows`): **Clients** (quotes with clients: the Finance
     hub's `Sent` segment), **Money** (overdue invoices: its `Overdue` segment, amber) and **Crew** (offers
     with no answer, `dashboardLists.pendingCrewOffers`). Each row is its count plus one fact and opens its
     own list (`/finance?tab=quotes&seg=sent`, `/finance?tab=invoices&seg=overdue`, `/crew`); the mockup's
     single `Open each ›` became a `›` on each row, since one link can't open three lists. Clients and
     Money read `financeHub.hubCounts`, so Home's counts are exactly the hub's segment counts, and the
     facts (`$337 quoted`, `$1,054 still owed`) are the hub's own money words (`moneyWords` in
     `src/lib/list-views/finance.ts`, `at least` when a read was cut). **Money stays behind the job-cost
     line**: `hubCounts` sends no `money` for a caller who fails `canSeeJobCost`, so the fact is ABSENT
     (the row and its count stay), never `$0`. A row with nothing waiting is absent; with none at all the
     card says `Nothing is waiting on anyone.`
3. **Footer** (`home-footer.tsx`), quiet words, each absent with nothing to say (and the footer absent with
   none): `Finish setup · 6 of 8 ›` while setup is unfinished, `6 crew booked` (`activeCrew`, the old Crew
   booked tile's figure) and `9 returns in the last 3 days ›` (opens Activity, which labels a `CHECK_IN`
   audit row "Return").
4. **Phone** (`useIsMobile`): the same blocks in the same order, one column. Out now and Waiting on use
   the compact row (`CompactRow` in `home-parts.tsx`): the count leads its first line of words, in the same
   line box (`2 items late back`, the count bold in its tone), the fact under it on the same left edge, and `›` when the row opens something; the whole row is the 44px target. Next keeps its dated
   rows, smaller. The footer stacks. `+ New job` is the sticky bar above the bottom nav
   (`PinnedAboveBottomNav`), not a header button.

Loading: each card shows a skeleton until its own reads land; the headline holds a blank line. A role
that can't READ jobs (`canReadResource(project)`) has no Out now or Next and the headline is `Home`.

## Gating

Every read is skipped when the role can't READ what it counts (`canReadResource`, the `read` action),
because `useAuthedQuery` doesn't catch errors; what it feeds is then absent. Every link also checks its
TARGET (`canOpenLink`, the shell's "any action opens it" rule); a row whose list the role can't open keeps
its words, unlinked.

| Read (`src/components/dashboard/use-home-data.ts`) | Read needed |
|---|---|
| `dashboardStats.bundle`, `projects.listPage` (out), `dashboardLists.upcoming`, `dashboardActivity.recentReturns` | `project` |
| `financeHub.hubCounts` (also answers `null` without invoice read; money only with job-cost) | `invoice` |
| `dashboardLists.pendingCrewOffers` | `project` + `crew` |

## `dashboardActivity.recentReturns`

`{ orgId, since }` → `{ count, truncated }`: the audit rows (`activityLogs`) with action `CHECK_IN` written
since `since`, through `by_organizationId_createdAt`, at most `RECENT_RETURNS_SCAN_CAP` (1000) rows read
(then `truncated`, printed `n+`). `requireOrgReadFor(…, "project")`, the same gate as `activityLog.list`.
`since` is `useStableNow() − 3 days` (a mount-time snapshot, never a fresh `Date.now()` in the args).

## The setup panel (folded into the footer)

`Finish setup` (C6, #1104, configure the company) and `Get started` (D1, #1105, do the first work) are ONE
panel (`setup-panel.tsx`, `useSetupPanel`): one progress figure and one list of rows, each derived from
real org state with a destination word (`Branding ›`). On Home it is the footer line
`Finish setup · 1 of 4 ›` (titled `Get started` once only that half has work left); clicking it unfolds
the rows in place (`aria-expanded`). Dismiss acts on each visible half (`Promise.allSettled`) and its Undo
calls `undismissNative` with exactly the ids that click created; a half already dismissed creates nothing,
so Undo doesn't touch it. The activation-dismissed analytics fire only for a dismissal that happened.
Milestone analytics (`useActivationMilestoneAnalytics`) are mounted by the footer, so they keep reporting
once the panel is dismissed.

## What happened to the widget board

The per-user drag-and-resize board (`react-grid-layout`, Customise mode, `Add widget` / `Reset layout`,
eleven widget kinds, UX Phase 11's Home v2 skin) is **removed from the app**. Nothing else depended on it:
the grid, the card shell, the widget registry and widgets, the layout hook, the widget-move helpers, the
Needs attention derivation and the Home row/page/widget menus are deleted, and so is the
`react-grid-layout` dependency. **There is no customisation any more**: every member sees the same Home.

What moved:
- **My tasks** has no Home widget; `/my-tasks` stays a valid route, linked from a job's Tasks section.
- **Needs attention**'s other lines (blockers, overbookings, sub-hires overdue, maintenance due) are not on
  Home; each lives on its own page (Overbookings, Suppliers, Maintenance, the job Overview's readiness).
- **Recent activity** is `/activity`; the footer's returns line opens it.

What is kept, on purpose: the Convex `dashboardLayouts` table and its `get` / `saveNative` functions (and
their tests and API registry rows) stay, so every user's saved arrangement survives and a later change can
either bring customisation back or drop the table with a migration. Nothing in the app reads or writes
them now.

## Tests

- `src/app/(app)/dashboard/__tests__/dashboard-page.smoke.test.tsx` renders the real page and sections over
  stubbed reads: the header (one headline, one primary, no Customise), the section order, Out now (late row
  only while late, `Chase returns ›`, the gear line, `Jobs · Out`), Next (window, tail, `Schedule ›`),
  Waiting on (links, money absent below the job-cost line, no finance read without invoice read, empty
  sentence), the footer (setup unfolds, returns opens Activity, absent items), a role without job read, and
  the phone's compact rows and single sticky `+ New job`.
- `src/components/dashboard/__tests__/setup-panel.smoke.test.tsx` drives the setup panel through the real
  footer: folded by default, destination words, pending invites, the merged Get started half, its title,
  Dismiss → Undo with exactly the created ids, partial failure.
- Pure: `src/lib/home-words.test.ts`, `src/lib/dashboard-links.test.ts` (every href is a real route and
  survives the target list's own URL parser, the finance hrefs land on the counted segment).
- Convex: `convex/dashboardActivity.test.ts` (`recentReturns` counts only this org's `CHECK_IN` rows in the
  window, and refuses another org); `convex/dashboardLayouts.test.ts` still covers the kept table.
