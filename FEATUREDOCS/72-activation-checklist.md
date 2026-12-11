# Activation Checklist

> Part of the multi-tenant/onboarding program (tracking #1063, Phase D: #1069). Design:
> [`docs/designs/onboarding-and-activation.md`](../docs/designs/onboarding-and-activation.md) §7.1-7.2.
> Mockup: [`docs/designs/mockups/onboarding-mockup.html`](../docs/designs/mockups/onboarding-mockup.html)
> screen 7.

The dashboard's "Get started" card (D1, #1105) — the tour that keeps up when someone ignores it.
Lives beside [the setup checklist](./71-org-setup-wizard.md#c6---finish-setup-checklist-1104)
(C6, #1104), never merged with it: setup is "configure the company" (currency, branding,
location, team), activation is "do the work" (add gear, book a job, put the gear on it).
Different job, different lifetime — a fresh org sees both cards at once.

## Four milestones, all derived — never stored

| # | Milestone | Derivation |
|---|---|---|
| 1 | First model | org has ≥1 `Model` |
| 2 | First asset | that model has ≥1 `Asset`/`BulkAsset` |
| 3 | First project | org has ≥1 `Project` where `isTemplate: false` |
| 4 | Model on project | that project has ≥1 line item referencing a model |

`convex/activationMilestones.ts`'s `state` query computes all four on every read from the org's
real `models`/`assets`/`bulkAssets`/`projects`/`projectLineItems` rows — nothing is cached or
progressed step-by-step. This is what makes the tour **deviation-tolerant** (same R-3.1 rule as
C6's checklist): an operator who ignores every prompt and adds five models by hand finds the
card already ticked when they next open the dashboard. Nothing to reset, resume, or desync.

"First" model/project is the **oldest** row in the org, not literally "the one the tour pointed
at" — Convex appends `_creationTime` as the implicit final tiebreaker on every index, so
`by_organizationId` in its default ascending order already returns it. No new index needed for
either lookup.

Two lookups can't use a plain indexed `.first()`:

- **"org has ≥1 non-template project"** has no compound `by_organizationId`+`isTemplate` index,
  and the existing `dashboardCounters.activeProjects` counter is a false friend here — it also
  excludes DRAFT/QUOTED/COMPLETED/CANCELLED projects (only `CONFIRMED`/`PREPPING`/`CHECKED_OUT`/
  `ON_SITE` count), so a brand-new DRAFT project (the normal state right after creation) would
  read as zero. `firstNonTemplateProject()` instead does a `for await` scan over
  `by_organizationId` ascending, returning the first row whose `isTemplate !== true` — per the
  Convex guidelines, `for await` iteration (not `.collect()`/`.take()`) is the sanctioned
  early-exit pattern, so this doesn't count against the repo-wide collect-ratchet either.
  Since this query is reactive on the dashboard's hot path, the scan is capped at
  `MAX_TEMPLATE_SCAN` (200) rows — an org that front-loads hundreds of templates before its
  first real project reads the milestone as "not yet done" past the cap rather than paying an
  ever-growing per-view read cost (the safe direction: this card only exists pre-activation, and
  an org with that many templates has almost always already created a real project and moved
  past this card).
- **"that project has ≥1 line item referencing a model"** — `projectLineItems.by_projectId` isn't
  filterable by `modelId` in the index range, so `hasLineItemReferencingModel()` is the same
  `for await` early-exit scan, bounded to one project's own line items.

`hasAssetForModel()` checks `assets`/`bulkAssets` by `by_modelId` with `.first()` on each in
parallel — a real asset can be either serialized or bulk, so both tables are checked and either
one satisfies the milestone.

## The card

`src/components/dashboard/activation-checklist.tsx`'s `useActivationState`. Since UX Phase 11
(§6c.2) it is the "Get started" half of Home's ONE setup panel (`setup-panel.tsx`, FEATUREDOCS/81),
not a card of its own: four rows, each with a destination word, sharing the panel's progress
line and its Dismiss. Home B folds the panel into the footer (`Get started · 3 of 4 ›` when only
this half has work left; clicking it unfolds the rows). Renders
nothing while loading, once dismissed, or once all four milestones are complete (same
disappears-for-good rule as C6's card). The dismiss is reversible by exactly one Undo (UX Phase
11): `orgActivationDismissalsWrites.undismissNative` deletes only the row that dismiss created,
only if it is the caller's own; `useActivationDismissal().dismiss()` resolves to that row's id and
`undismiss(id)` reverses it (same shape as FEATUREDOCS/71's setup card). The panel's Dismiss toast
carries that Undo.

**Every row is the link to its next action, named by a destination word** (`Models ›`,
`Assets ›`, `New job ›`, `Equipment ›`). Since UX Phase 11 this replaces the old inline CTA
button on the active row, so the panel reads as one list of rows. A done row shows the milestone's
actual value in a small mono chip (e.g. the model's real name) instead of a generic checkmark, so
the row reads as a fact rather than a scoreboard. Row targets are the real creation routes, not a
wizard step — there is one place each of these things is actually done:

- Model → `/assets/models/new`
- Asset → `/assets/registry/new?modelId=<firstModelId>` (prefills the model via the registry
  form's existing `preselectedModelId` support)
- Project → `/projects/new`
- Line item → `/projects/<firstProjectId>?tab=equipment` (the project detail page's Equipment tab
  is where line items live)

## The dismissal — its own table, not a reuse

The one persisted bit is `orgActivationDismissals` (`convex/schema.ts`), its own tiny mutations
module (`convex/orgActivationDismissalsWrites.ts`, file-for-file identical shape to
`orgSetupDismissalsWrites.ts`) with its own write-kill-switch domain (`"org-activation"`, not
`"org-setup"` or `"notifications"`). Same reasoning as C6's `orgSetupDismissals`: reusing
`notificationDismissals` would tie this dismissal to that table's `pruneStaleNative` GC (which
only knows about the notification bell's own keys, and would silently delete an unrelated row the
next time it runs); reusing `orgSetupDismissals` itself would tie two features with genuinely
different lifetimes to one write-kill-switch domain and one dismissal timeline. At most one row
per `(organizationId, userId)` — both ids come from the verified auth token
(`getAuthContext`/`requireSelfScope`), never a client arg, since a member only ever owns their own
dismissal.

## Copy

DESIGN.md sanctions personality only in empty states and onboarding moments, and bans it in
alert/compliance/overdue contexts. This card is squarely in the sanctioned zone: sentence case,
no mascot, no generic SaaS filler ("Manage your gear directory"). Row copy and the card's title/
subtitle are the mockup's literal strings (screen 7) — "Get started", "About 5 minutes. Pick up
wherever you left off.", "Add a piece of gear you own" / "Add a real unit of it" / "Create your
first job" / "Put that gear on the job" — dry and specific rather than generic ("gear" and "job"
throughout, never "asset inventory" or "engagement").

## D2 — helper-rail coaching, in-flow not over-flow (#1106)

`/assets/models/new`, `/assets/registry/new`, `/projects/new`, and the project detail page's
Equipment tab each carry coaching copy for the one milestone they correspond to — but **only**
while that milestone is the org's current *active* one (`useActiveMilestoneKey`,
`src/hooks/use-activation-milestones.ts`), i.e. every earlier milestone is done and this one
isn't yet. A returning user who's long past onboarding, or who navigates to `/assets/models/new`
to add a SECOND model, sees the form's ordinary hint unchanged — coaching is not "always on for
this page," it's "on for this page only during the one visit that actually needs it."

**Explicitly no tour library** (`package.json` has none, and stays that way). Overlay tour
libraries spotlight via a portalled fixed layer — this codebase has documented scar tissue
exactly there (a Radix modal `Dialog`'s `pointer-events: none` body lock; `OverlayLockReset`
exists solely to self-heal orphaned inert locks from it, see CLAUDE.md "DOM Safety"). Coaching
instead renders INTO each form's existing sticky helper rail — the `SmartFormLayout`/
`SmartFormRail` pattern (`model-form.tsx`) and its pre-migration inline-aside twin
(`asset-form.tsx`/`project-wizard.tsx`), described as the reference pattern in FEATUREDOCS/08.
`CoachingTip` (`src/components/onboarding/coaching-tip.tsx`) reproduces the same eyebrow+tip
markup rather than depending on `SmartFormRail` itself, so it drops into either shape unchanged.
No portal, no z-index, nothing that can ever swallow a click.

The Equipment tab has no helper rail (it's a table/list UI, not a form) — its coaching instead
sits at the top of the existing `DetailSidebar` (`src/app/(app)/projects/[id]/page.tsx`), gated
so it can ONLY appear on the org's first project (D1's `firstProjectId` — the one the milestone
actually tracks) while its Equipment tab is open. `CoachingTip`'s `hideWhenInactive` prop makes it
render nothing (rather than an empty fallback block) once that milestone stops applying, since
this call site has no ordinary hint of its own to fall back to.

**Single source of truth for "which milestone is active":** `src/lib/activation-milestones.ts`
(`MILESTONE_ORDER`, `milestoneDone`, `activeMilestoneKey`) is imported by BOTH the dashboard
checklist (D1) and the coaching rail (D2) — one definition of the milestone order and "done"
predicate, not two that could drift (R-3.1).

**Anti-rot (the issue's own requirement):** `src/lib/onboarding-tour.ts`'s `TOUR_CONTENT` names a
`data-tour-anchor` string per milestone, placed on the one real form field/button the coaching
copy is actually about (the model Name input, the asset's model-picker field, the project Name
input, the Equipment tab's Add button). `onboarding-tour-anchors.test.ts` greps the whole `src/`
tree for every anchor named in `TOUR_CONTENT` and fails if one's missing — a moved/renamed field
becomes a red test, not a silently-stale tip pointing at nothing. The milestones themselves never
need this kind of guard (they're derived from live data, not UI structure); only the coaching
copy's anchor is UI-coupled, and by design there are exactly four of them.

**"Hide tips" is honest about its scope**, per the issue: its own label says it only hides this
coaching, not the dashboard's "Get started" checklist. It's a `usePersistentPref` boolean
(`onboarding-tips-hidden`, the existing per-signed-in-user localStorage hook — no new Convex
table for a preference this low-stakes), so it survives navigation and reload. There is
deliberately no in-app "show tips again" control in this iteration — since coaching only ever
appears during the brief pre-activation window anyway (it stops showing the moment its milestone
is done, same as everything else on this card), the cost of a wrong click is low; a settings-page
reset can be added later if that turns out wrong.

## D3 — chained hand-offs, offered not forced (#1107)

Each of the three creation forms D1/D2 track (model, asset, project) offers the next step in the
chain in its own success toast, ONLY when that specific creation is the one completing the org's
currently-active milestone — never for an established org's routine 50th model. The existing
post-save navigation (to the new entity's own detail page) is unchanged either way; the hand-off
is purely an extra `action` button on the same `sonner` toast (`toast.success(msg, { action: {
label, onClick } })`), never a redirect of its own.

1. **Model → asset.** `model-form.tsx` reads `useActiveMilestoneKey(orgId) === "model"` before
   submit. On a successful (non-edit) create, offers "Add an asset" → `/assets/registry/new?modelId=<id>`
   (the registry form's existing `preselectedModelId` support, unchanged from before D3).
2. **Asset → project.** `asset-form.tsx` reads the FULL `useActivationMilestones` state, not just
   the active key — the "asset" milestone (`convex/activationMilestones.ts`'s `hasAssetForModel`)
   is scoped to the org's FIRST model specifically, so an org with two models whose first-ever
   asset lands on the SECOND one has NOT completed the milestone even though "asset" is next in
   the abstract. The hand-off additionally checks `v.modelId === activationState.firstModelId`
   before offering "Create your first job" → `/projects/new`. Covers both the single- and
   multi-asset (`extraAssets`) create paths — one toast either way, since `createMany` is one
   mutation call regardless of how many tag rows were added.
3. **Project → line item.** `project-wizard.tsx` reads the full state too, for `firstModelId`/
   `firstModelName` — offers `"Add <model name> to it"` → `/projects/<id>?tab=equipment&modelId=<firstModelId>`.
   Templates (`isTemplate`) never complete the "project" milestone (excluded by
   `activationMilestones.ts` itself) and so never offer this hand-off.

**The equipment-tab deep link auto-opens the add dialog with that model pre-selected** — new
plumbing threaded through `EquipmentAddForm` (`preselectedModelId` prop, seeds `selectedModelId`'s
initial state) → `UnifiedAddDialog` (same prop, passed to the `"own-stock"` body only) →
`EquipmentTab` (`autoOpenAddModelId` prop). Two correctness traps an adversarial review caught
before this shipped:

- **The URL param has to be consumed once, not read live.** `page.tsx` captures
  `?modelId=` via a LAZY `useState` initializer (read once, not on every render) and immediately
  scrubs it from the URL in a mount-only effect. Radix `TabsContent` unmounts inactive tab panels
  (no `forceMount`), so switching away from Equipment and back remounts `EquipmentTab` — which
  resets its own one-shot `useRef` guard. Without scrubbing the URL, a stale `?modelId=` would
  still be sitting there on remount and the dialog would pop open again on every return visit to
  the tab, for the rest of the page session.
- **The preselect can't ride the raw prop for the tab's whole lifetime.** `EquipmentTab` copies
  `autoOpenAddModelId` into local one-shot state (`pendingAutoModelId`) exactly when it
  auto-triggers the open, and clears it the moment the dialog closes (`onOpenChange`). Passing the
  raw prop straight through to `UnifiedAddDialog` would silently preselect the hand-off's model on
  every LATER manual "Add" click too, since the prop itself stays truthy for as long as the tab
  component is mounted — only the local state is actually one-shot.

No dedicated component test was added for the deep-link plumbing itself (`equipment-add-form.tsx`/
`unified-add-dialog.tsx`/`equipment-tab.tsx` have no existing test harness to extend — each is a
large, heavily-hook-dependent component, and standing one up from scratch was judged
disproportionate to this change); typecheck, lint, the full suite, and the existing
`project-wizard` smoke tests (updated to mock the new milestone read) cover the regression
surface instead.

## D4 — onboarding funnel analytics, PII-safe (#1108)

Instruments the whole path from `/welcome`'s three-way fork through `/setup`'s five steps to each
of the four D1 activation milestones, so drop-off is visible as a PostHog funnel instead of a
guess. R-8.12.4 governs every property: enum-ish strings and counts only — never an org name,
email, address, or free-text field, and (unlike the rest of the app's PostHog convention) not
even a cuid, since a step/milestone/choice name plus a count is already the least-identifying
shape this schema supports. `src/lib/analytics.ts` is the single source of truth for both the
seven new event-name constants and the three value unions each event's properties are drawn from
(`OnboardingForkChoice`, `SetupStepId`, `ActivationMilestoneId`) — every call site types its
literal against the relevant union with `satisfies`, so a typo or a renamed step is a compile
error, not a silently-forked PostHog insight.

1. **Fork chosen** (`onboarding_fork_chosen`, `{ choice }`) — fired at the moment each of
   `/welcome`'s three paths commits: creating an org, submitting a valid invite code, and
   requesting to join a domain-matched org.
2. **Setup steps** (`setup_step_viewed` / `setup_step_completed` / `setup_step_skipped`, `{ step }`)
   — each of the five `/setup` steps fires `viewed` once on mount and exactly one of
   `completed`/`skipped` on its way out, via a new `onStepOutcome` callback prop each step calls
   right before its existing `onDone()`. Step 1 ("company") is never skippable so it only ever
   fires `completed`. `step-team-gear.tsx`'s two buttons ("Skip for now" / "Finish setup") each
   report their own outcome independently — this reflects which button the user clicked, not a
   difference in what gets written, since both buttons finish setup either way.
3. **Activation milestones** (`activation_milestone`, `{ milestone }`) —
   `useActivationMilestoneAnalytics` (`src/hooks/use-activation-milestones.ts`) watches the same
   `useActivationMilestones` state D1's checklist reads, and fires once per milestone the instant
   it flips from not-done to done during THIS mount. A milestone already done the first time state
   resolves never fires — that would misreport a historical completion (e.g. an org active for
   months before this instrumentation shipped) as a fresh one on every page load. Mounted
   unconditionally inside `SetupPanel`, ahead of its early return, so it observes state while the
   panel renders.
4. **Checklist dismissed** (`activation_checklist_dismissed`, `{ milestones_done }`) — fired from
   the existing Dismiss button, with a count (0-4) of how many milestones were already done at
   dismiss time — never which ones, since that would need the same enum-mapping the milestone
   event already owns and a count is enough to tell "dismissed early" from "dismissed after
   finishing."

`docs/pii-inventory.md`'s PostHog section documents the even-more-restrictive (no-id) shape of
this event family. Test coverage: `analytics.test.ts` locks the seven wire names down verbatim (a
rename here forks whatever PostHog funnel/insight was built against the old name);
`use-activation-milestone-analytics.test.tsx` covers the no-fire-while-loading,
no-fire-for-already-done, fires-once-per-transition, and never-re-fires-on-rerender cases with a
mocked `useAuthedQuery`.
