# Cloud session prompt: every info page on the card spec, a size smaller

You are working in the RVLT Flow repo (Next.js 16 + Convex, GitHub `TwoToned/gearflow`). Start from branch
**`claude/record-cards-brief`**. It is `main` plus this brief and its reference pack, so branch your work off it and the
pack travels with your first PR.

## Look at the reference pack first

Everything is in **`docs/designs/record-cards/`**; open `README.md` there for what each file is. Read the images
before you write any code:
- `owner/asset-before-flat.webp` and `owner/job-finance-after-cards.webp` are the owner's own side-by-side. The asset
  page is the "before", and the Finance tab is what every info page should feel like.
- `live/*` are the shipped card pages on desktop and phone: Home, job Overview, job Finance, job Logistics, plus
  `asset-before-desktop.png`.
- `mockups/*` are the approved design-canvas mockups (Home B, Overview A, Logistics A, desktop and phone) and their
  HTML source with exact inline sizes.

The live pages and mockups show the layout and hierarchy to copy. Their **scale** is what the owner wants reduced
(Part 1 below).

## What the owner wants

Every **info page** (a page that shows one record) should follow the new card layout that just shipped on the job
**Finance** tab and the job **Overview**. The owner compared the asset record with the job Finance tab and said the
Finance tab is "so much easier to read".

They also had one note: the new layout is **a bit too big**. "We are not babies, it can be a bit smaller, but I like
the cards and stuff." Keep the cards and the structure, and tighten the scale everywhere, including the pages that
already use it.

## The new spec, as shipped (read these first)

Reference implementations, on `main`:
- Job Finance tab: `src/components/projects/finance/` (`money-line.tsx`, `finance-tab-parts.tsx`, `invoice-row.tsx`).
  It has one bordered money card with a big figure, a four-step strip (Quoted · Accepted · Invoiced · Paid) and one
  quiet fact line. Then comes a "Next" card with one sentence and one red verb, then an amber notice card only when
  something is wrong, then the Documents list.
- Job Overview: `src/components/projects/overview/`. `now-card.tsx` is a Now card with one sentence, its facts, one
  red verb and at most one quiet verb. `readiness-section.tsx` is a "Before the gear leaves" card with failing rows
  as links and clear checks folded. `context-cards.tsx` holds the When · Where · Who · Money cards (2 × 2, a row of 4
  from `xl`, one `label … value` list on a phone) and Recent folded to one line. The words come from the pure
  `src/lib/job-now.ts`.
- Home (`src/app/(app)/dashboard/`) and job Logistics (`src/components/projects/logistics/`, one card per day)
  use the same card language.
- `DESIGN.md`: read the whole section "The owner's UI/UX standard: a surface answers, it never dumps". That means
  one headline, one next step, each fact once, detail folded, verbs scarce, empty or idle things absent (never "0",
  never "None set"), and rows that stack on a phone. Also read the dated decision entries for Home B, Job Overview A
  and Logistics A.

What makes the reference pages easier to read, in contrast with the asset page today
(`src/components/assets/detail/asset-overview.tsx`, `asset-facts.tsx`), which is flat text on the page background:
1. **Bordered cards group what belongs together.** A reader sees four boxes, not 30 loose lines.
2. **The top card answers "where is this, and what do I do next"** in one sentence, with one red verb (or none).
3. **A state strip or progress line** shows the record's stage when it has one.
4. **A problem gets its own tinted card** with its fix, and it is absent when nothing is wrong.
5. **Facts sit in small label/value cards**, each fact once. A missing fact is a muted "No x yet" plus its fix link,
   never a dash wall.

## Part 1: make the card scale smaller, in ONE place

Today the card pieces are large. For example, `now-card.tsx` uses `t-display` for its sentence, `p-[18px]
md:px-7 md:py-[26px]` padding and `border-2`, and the Finance figure is display size. Do this before touching any
page:
- Pull the card primitives into ONE shared kit, so every page uses the same pieces and the scale is set once:
  - the card shell
  - the headline sentence
  - the big figure
  - the fact card
  - the notice card
  - the stage strip
  - the "n checks clear ▸" fold

  Extend `src/components/people/record-overview.tsx` / `record-shell.tsx` if that's the natural home, or add a
  `src/components/ui/record-cards/` kit. Don't fork a second kit.
- Scale it down about one step:
  - **Card headline sentence:** about 22–24px, down from display size.
  - **Big money figure:** about 28–30px.
  - **Body:** 14px. **Captions:** 12–13px.
  - **Card padding:** about 16–20px, down from 26–28px.
  - **Border:** 1px instead of 2px.
  - **Gaps:** tighter between cards.
  - **Buttons in cards:** the small size.

  Express it with the existing type tokens in `src/app/globals.css` and `DESIGN.md` (add a token only if none fits),
  not one-off pixel values. The page h1 rule (`page-title-h1.test.ts`) still applies.
- Move the four shipped surfaces onto the kit so they shrink too: the job Finance tab, the job Overview, Home and the
  Logistics day cards. Their behaviour, words and gates stay exactly as they are.

## Part 2: move every info page onto the card spec

The record pages, roughly in this order (confirm the list from `src/lib/nav.ts` and the `[id]` routes):
1. **Asset** (`src/components/assets/detail/`): the pilot, and the owner's own example. Do it first, in its own PR.
2. **Model, kit, location, category** (`src/components/assets/…`, `src/components/locations/…`).
3. **Client, supplier, supplier order, crew member**. These are the People records on `RecordShell` and
   `record-overview.tsx`, so change the kit once and all four follow.
4. **Maintenance record, test & tag record.**
5. Any other single-record page you find, such as the warehouse job page header or settings detail pages, only
   where it is an info page and not a working surface. Note in the PR anything you deliberately left alone.

For each page:
- The top card says where the record is and what to do next. For example, an asset reads "Out on Active End Of Year
  Concert · 6 days overdue", with one verb like `Chase return` only if a write already backs it.
- Readiness or health becomes a "checks" card: failing rows link to their fix, and clear rows fold into
  "n checks clear ▸".
- The rest is small fact cards, each fact once. Anything already in the header's meta line is not repeated.
- The rail on non-Overview tabs keeps working; restyle it with the kit only if it is cheap.
- Phone: cards stack in one column; fact cards become one `label … value` list, as the job Overview does.

## Rules that bind (read `CLAUDE.md` and `POLICY.md`; they win on any conflict)

- **UI only.** Reuse the existing reads, derivations and writes. No new stored fields and no second copy of a rule:
  - asset health is `assetHealth()`
  - kit state is `deriveKitState`
  - order hire state is `orderHireState`
  - each money gate (`canSeeJobCost`, `canSeeCrewPay`, `noFinancials`) stays where it is; a hidden figure is absent,
    never zero

  If a page truly needs a new read, follow CLAUDE.md: `requireOrgReadFor`, org-checked, `ReadBudget`, an `agentOps`
  annotation, then `pnpm run api:registry && pnpm run api:docs && pnpm run api:mcp`.
- A verb appears only if an existing write backs it, and it is absent (never disabled) when the server would refuse.
  Keep every Undo, confirm and `ActionMenu` builder.
- **pnpm only.** Never push Convex (`convex dev` / `convex deploy`). Never touch production data.
- Never call `Date.now()` inside `use*Query*` args. Radix overlays use `asChild`. Tooltip needs a `TooltipProvider`.
  Never put a Base UI popup inside a Radix Dialog.

**Gates.** Every PR must pass these:
- `pnpm exec tsc --noEmit -p .`
- eslint on changed files
- `node scripts/complexity-ratchet.mjs`
- `pnpm run knip-ratchet`: delete code the redesign leaves unused, no knip ignores
- `pnpm run -s api:registry:check` when `convex/` changed
- vitest for touched areas, including `src/lib/__tests__/mobile-compliance.test.ts`: hover-reveal controls need
  `pointer-coarse:opacity-100`
- the `e2e/` specs that touch a changed page: grep them and update them to the new markup without loosening what
  they prove

Add or update a jsdom smoke test per page that renders it with realistic data and asserts the headline, the cards
and the empty states.

**Docs go in the same PR.** That means the page's `FEATUREDOCS/` file, `DESIGN.md` (one dated decision entry for
"record pages on the card kit, one size smaller", plus the kit's spec), `CLAUDE.md` where it describes a page's old
layout (for example the "Record Overview and History are ONE kit" paragraph and the asset-page notes), and
`docs/glossary.md` if words change.

**Commits and PRs.**
- Make atomic commits. End every commit message with:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- Open one PR per step: Part 1 (the kit, plus the four shipped surfaces shrinking), then the asset pilot, then each
  page group.
- Every PR body says what changed, how it maps to the reference pages, the checks that ran, anything not built, and
  a size rationale if it is over 400 changed lines. End it with:
  `🤖 Generated with [Claude Code](https://claude.com/claude-code)`
- Merge commits only. Never rebase or force-push; merge `main` in to resolve conflicts.
- **Do not merge your PRs.** The owner reviews them, starting with the kit and the asset pilot, before the rest go
  in. Stack the later page PRs on the kit branch if you need to keep moving.

## Done means

Every info page reads like the job Finance tab: cards, one headline, one next step, each fact once, empty things
absent. Everything is about one size smaller than the shipped cards, with the scale set in one shared kit. All
gates are green, the docs are updated, and the PRs are open for review.
