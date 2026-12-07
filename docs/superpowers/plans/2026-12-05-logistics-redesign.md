# Job › Logistics redesign (services and crew) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One-action service add built like adding gear, crew managed on the job (ad-hoc add to a service or the whole job, manual status with an exact Undo), calm one-line rows.

**Architecture:** Server first: extend the ONE crew-call verb table with `set`, add ONE bulk status write with a `fieldEditUndo` Undo, extend `createManyNative` (service + initial status), give `createServiceNative` a `recordRowOp` audit row and an exact Undo shared with Duplicate's. UI then reuses Equipment's `AddBarCommand` (browse-all + section headings), rebuilds the Timeline columns, replaces By person + Project crew with one Crew view, grows Pick crew into Add crew.

**Tech Stack:** Next.js 16, React 19, Convex (+ convex-test), Radix overlays, Vitest + jsdom, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-05-logistics-redesign-design.md` (mockup: `docs/designs/logistics-redesign/mockup.html`).

## Global Constraints

- pnpm only; `pnpm exec convex`, never `npx`; never push to any Convex deployment. Verify Convex with `pnpm test`.
- Heavy commands under `taskpolicy -b nice -n 19`.
- `throw new ConvexError(...)`, never `Error`, in `convex/`.
- No second transition table, no second add-crew write, no client-supplied "restore to" value; every Undo takes ids only.
- Crew pay ABSENT below `canSeeCrewPay` (never `$0`); no mail from setting a status or adding crew.
- `src/components/ui/line-row.tsx`: additive changes only (another branch reworks it).
- Radix overlays compose with `asChild`; never a Base UI popup inside a Radix modal Dialog.
- New agent-reachable mutations get an `agentOps` `danger` entry; then `pnpm run api:registry && pnpm run api:docs && pnpm run api:mcp`, commit all three outputs.
- Copy: "Sets the status. Nobody is emailed." · `Add "<name>" as your own service` · `Pending — offer later` / `Confirmed — already booked` · `The whole job` · `+ Add crew`.
- Atomic signed commits (1Password GPG). If signing fails, stop and ask; never `--no-gpg-sign`.

## Review Focus

1. A person already on service A is added to service B of the same job → created (skip is per service, not per job). Test in Task 2.
2. Setting CONFIRMED on a call that already has `confirmedAt` → stamp kept, Undo restores the exact prior status only. Test in Task 1.
3. Undo of a status set after someone else changed the call → that call is kept and named, the rest restored; second Undo refuses. Test in Task 1.
4. Typing a name that equals a default kind ("delivery") → no "your own" row duplicating it. Test in Task 4.
5. Undo of a quick-added service after the sheet saved an edit → refused with "it was edited", service stays. Test in Task 3.

---

### Task 1: `set` verb + `setStatusManyNative` / `undoSetStatusManyNative`

**Files:**
- Modify: `convex/lib/crewCallTransitions.ts` (add verb `set`, FROM = all seven statuses)
- Modify: `convex/crewAssignmentsWrites.ts` (two mutations + agentOps `danger: "medium"` each)
- Modify: `src/hooks/use-crew-assignment-writes.ts` (`setStatusMany`, `undoSetStatusMany`)
- Test: `convex/crewAssignmentsSetStatus.test.ts`; extend `convex/lib/crewCallTransitions.test.ts` if it exists

**Interfaces:**
- Produces: `canCrewCall(status, "set")` (true for every status); 
  `api.crewAssignmentsWrites.setStatusManyNative({ orgId, ids: string[], status: CrewAssignStatus, now, actor, auditId }) → { changed: { id: string; auditId: string }[]; skipped: { id: string; reason: string }[] }` (per-call audit id = `${auditId}:${id}`, `recordFieldEdit` over `status`, `confirmedAt`, `confirmedById`; `crew:update`; `assertBulkSizeOk`);
  `api.crewAssignmentsWrites.undoSetStatusManyNative({ orgId, items: { id; auditId }[], now, actor }) → { restored: string[]; kept: { id; reason }[] }` (per-call `undoFieldEdit`, catch → kept, the `peopleBulkWrites.undoManyNative` shape).
  Hook: `setStatusMany(ids, status) → Promise<{ changed; skipped }>`, `undoSetStatusMany(changed) → Promise<{ restored; kept }>`.

- [ ] Step 1: tests — `set` allowed from every status; setStatusMany changes PENDING→CONFIRMED stamping `confirmedAt=now`, `confirmedById=actor.userId`; same-status skipped `"already <word>"`; foreign-org id skipped `"not found"`; CONFIRMED with existing `confirmedAt` keeps it; one audit row per changed call; Undo restores status (and clears a stamp it added); Undo by another user → kept; Undo after a later status change → kept `CHANGED_SINCE`; second Undo → kept `ALREADY_UNDONE`; no `crewServices` cost change.
- [ ] Step 2: run `taskpolicy -b nice -n 19 pnpm vitest run convex/crewAssignmentsSetStatus.test.ts` → FAIL.
- [ ] Step 3: implement; no recalc (status is structural, matches `bulkStatusNative`).
- [ ] Step 4: run → PASS. Regenerate registry/docs/mcp.
- [ ] Step 5: commit `feat(crew): set a call's status by hand with an exact Undo`.

### Task 2: `createManyNative` adds to a service, as Pending or Confirmed

**Files:**
- Modify: `convex/crewAssignmentsWrites.ts` (`createManyNative`, `skipReasonForNewCall`, `insertPendingCall` → `insertNewCall`, `undoCreateManyNative`, `whyCallStays`)
- Modify: `convex/projectServicesWrites.ts`: export `deriveCrewTimes` (or move it to `convex/lib/serviceSchedule.ts` beside `serviceTypeToPhase`; prefer the move)
- Test: extend `convex/crewAssignmentsCreateMany.test.ts`

**Interfaces:**
- Produces: `createManyNative` args gain `serviceId?: string`, `status?: "PENDING" | "CONFIRMED"` (default PENDING). With `serviceId`: service must be this org's and this project's (`ConvexError("Service not found")`); call takes `serviceId`, service `date`/`endDate`, `deriveCrewTimes(...)`, `phase = serviceTypeToPhase(type)`, `crewRoleId = item.crewRoleId ?? service.crewRoleId`; skip reason `"already on this service"` when the member holds a live call on THAT service; after insert `recalcServiceCostFromCrew` + `recalcServiceChargeFromCrew`. Without `serviceId`: unchanged job-level rule. Forward details gain `createdStatus` and `serviceIds`.
- `whyCallStays(doc, createdStatus)`: status must equal `createdStatus` (absent = PENDING); a service call is allowed; Undo recalcs each touched service then the job.

- [ ] Step 1: tests — person on service A added to service B → created; same service twice → skipped `"already on this service"`; CONFIRMED stamps `confirmedAt`/`confirmedById`; service from another project → throws; service cost rolls up the new call's `estimatedCost`; Undo removes CONFIRMED-created calls still CONFIRMED and recalcs the service cost back; Undo keeps a call whose status moved.
- [ ] Step 2: run → FAIL. Step 3: implement. Step 4: run whole `convex/crewAssignments*.test.ts` → PASS; regenerate registry/docs/mcp.
- [ ] Step 5: commit `feat(crew): add crew to a service or the job as Pending or Confirmed`.

### Task 3: Exact Undo for a created service

**Files:**
- Modify: `convex/projectServicesWrites.ts` (`createServiceNative` audit via `recordRowOp` op add, action kept `"created"`; new `undoCreateServiceNative`; extract `undoAddedService(ctx, a, label)` used by it and `undoDuplicateServiceNative`; agentOps `undoCreateServiceNative: { danger: "high" }`)
- Modify: `src/hooks/use-project-service-writes.ts`: `create` returns `{ id, auditId }`; add `undoCreate(r)`
- Test: `convex/projectServicesCreateUndo.test.ts`

**Interfaces:**
- Produces: `api.projectServicesWrites.undoCreateServiceNative({ id, orgId, forwardAuditId, now, actor }) → { removed: true }`; refuses `CHANGED_SINCE` "it was edited" / "it was linked to a line" / "crew was added to it", `NOT_AUTHOR`, `ALREADY_UNDONE`.

- [ ] Step 1: tests — create then undo removes the row and recalcs; edit then undo refuses; crew call then undo refuses; other user refuses; twice refuses; Duplicate's existing tests still pass.
- [ ] Step 2–4: fail, implement, pass; regenerate registry/docs/mcp.
- [ ] Step 5: commit `feat(logistics): a created service has an exact Undo`.

### Task 4: `AddBarCommand` browse-all + sections; Logistics `+ Add` popover

**Files:**
- Modify: `src/components/ui/add-bar.tsx` (additive props: `browseAll?: boolean` lists results with an empty query and no kind; `AddBarResult.section?: string` renders a heading row when it changes; `AddBarResult.icon?: ReactNode`; `kinds` may be `[]`)
- Create: `src/components/projects/logistics/add-service.tsx` (`LogisticsAdd`: desktop Popover with red `Add` + kbd `A`, scoped hotkey `[data-shortcut-scope="logistics"]`; phone `PinnedAboveBottomNav` `Add service` + `BottomSheet`), pure `serviceAddResults(query, templates) → AddBarResult[]`
- Modify: `use-quick-add.ts` (own-name result → type `MISC`, title = typed name; Enter/click: create, close, open the service sheet; toast Undo = `undoCreate`)
- Delete: `add-service-bar.tsx` chips/search (keep `parseResultId` in `add-service.tsx`)
- Test: `src/components/projects/logistics/__tests__/add-service.smoke.test.tsx`, `src/components/ui/__tests__/add-bar.test.tsx` (extend)

**Interfaces:**
- Produces: `serviceAddResults(query: string, templates: ServiceTemplateLite[]): AddBarResult[]` — ids `type:<TYPE>`, `tpl:<id>`, `own:<name>`; sections `Services` / `Templates`; own row only when the trimmed query is non-empty and matches no default label or template title case-insensitively.

- [ ] Step 1: tests — empty query lists 8 services then templates under headings; "gen" filters and adds `Add "gen" as your own service`; "delivery" adds no own row; opening the popover (click `Add`) renders the listbox; picking a row calls create and opens the sheet.
- [ ] Step 2–4: fail, implement, pass (`pnpm vitest run src/components/projects/logistics src/components/ui/__tests__/add-bar.test.tsx`).
- [ ] Step 5: commit `feat(logistics): add a service from one menu, like adding gear`.

### Task 5: Toolbar, Timeline rows, crew children, Crew view

**Files:**
- Modify: `lane-bar.tsx` → toolbar: `Timeline · Crew n` words, needs line, search `w-64`, `Filter ▾` (All / Transport / Site / Labour / Needs crew), ⋯, `LogisticsAdd` (Timeline) / Add crew (Crew)
- Modify: `timeline.tsx`, `service-rows.ts`, `service-cells.tsx`: fixed one-line widths (When 118px, Crew 232px, Charge 96px, Status 132px), `whitespace-nowrap`/`truncate`; `internal` in body font (`text-caption text-muted`, not `t-mono`)
- Modify: `logistics-state.ts`: `useServiceExpansion` starts with every service that has crew open
- Modify: `crew-children.tsx`: `+ Add crew` link row under EVERY service (`· n needed` when short, `· Send n offers` when pending > 0)
- Create: `crew-view.tsx` replacing `people-view.tsx` + `project-crew.tsx` (`groupCrewByDay(rows) → { key; title; rows }[]`, `Whole job` last for calls with no service); header line from `projectCrewSummary`
- Remove `ProjectCrewSection` from the Timeline
- Test: `__tests__/crew-view.smoke.test.tsx`, update existing logistics tests that referenced By person / Project crew

- [ ] Step 1: tests — `groupCrewByDay` order and `Whole job`; crew view renders names and status words; a service with full crew still shows `+ Add crew`; `internal` cell has no mono class; children open by default.
- [ ] Step 2–4: fail, implement, pass.
- [ ] Step 5: commit per surface (toolbar, rows, children, crew view).

### Task 6: Add crew sheet + manual status menus

**Files:**
- Rename/modify: `pick-crew-sheet.tsx` → `add-crew-sheet.tsx` (`AddCrewSheet({ open, onOpenChange, orgId, projectId, services, initialServiceId: string | null, onRequestAvailability })`): `To` select (services of the job + `The whole job`), `Add as` (Pending/Confirmed), role filter, ranked list (`rankMembers` unchanged), `+ New crew member` inline (first, last, phone, email via `useCrewWrites().create`, then picked), Save = ONE `createManyNative`; toast Undo `undoCreateManyNative`
- Modify: `crew-ui.tsx` `StatusMenu`, `use-logistics-writes.ts` `setCrewStatus` → `setStatusMany` with toast Undo `undoSetStatusMany` (names kept calls); menu note "Sets the status. Nobody is emailed."
- Modify: `src/lib/row-actions/crew.ts` status children gate on `canCrewCall(s, "set")`
- Test: `__tests__/add-crew-sheet.smoke.test.tsx`, `__tests__/crew-status-menu.smoke.test.tsx`

- [ ] Step 1: tests — sheet renders To / Add as / New crew member; choosing `The whole job` sends no `serviceId`; Confirmed sends `status: "CONFIRMED"`; opening a status menu lists the other six statuses and the note; choosing one calls `setStatusMany`.
- [ ] Step 2–4: fail, implement, pass.
- [ ] Step 5: commits `feat(logistics): add crew to a service or the job` and `feat(logistics): set crew status by hand with Undo`.

### Task 7: Phone day mode, docs

**Files:**
- Modify: `day-mode.tsx`: card = time + status, title, where, crew lines with status menus, `+ Add crew`; search and Filter in ⋯; pinned `Add service`
- Docs: `FEATUREDOCS/84-job-logistics.md` (rewrite Shape, AddBar, crew rows/Project crew, Not built), `FEATUREDOCS/31-*` (manual status, add crew to a service/job, `set` verb), `DESIGN.md` (Logistics row columns), `CLAUDE.md` crew-planner paragraph (`set` row + `setStatusManyNative`)
- Test: extend the day-mode test (crew line + status menu render)

- [ ] Step 1–4: test, fail, implement, pass.
- [ ] Step 5: commits.

### Task 8: Verify and ship

- [ ] `taskpolicy -b nice -n 19 pnpm lint`, `pnpm exec tsc --noEmit`, `pnpm test` (background), `pnpm run api:registry:check`, knip if the repo has it.
- [ ] Browser check on `pnpm dev` (own preview deployment only if needed; otherwise jsdom proof) at desktop and 375px.
- [ ] Push branch, open PR against main (do not merge), bind it with ccd_pr.
