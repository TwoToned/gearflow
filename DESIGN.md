> **Authority / adoption note (2026-10-20).** This is Flow's historical product
> composition guide, subordinate to RVLT-Labs/rvlt-designlanguage v1.3.0 at
> `f1a1825a0e07d9df56b3133151299dcd25216f9c`.
> Read [canonical authority](https://github.com/RVLT-Labs/rvlt-designlanguage/blob/f1a1825a0e07d9df56b3133151299dcd25216f9c/docs/AUTHORITY.md)
> and authority.json first: normative rules, explicit §19 product contracts,
> tokens/contrast, registry public APIs, verified examples, marketing expression.
> The pinned DESIGN.md and tokens/contrast/registry win over historical recipes
> below; marketing never overrides app accessibility or component behavior.
> Semantic adoption: action-red fills under white labels; red-text for red words;
> input/control-line boundaries; muted readable secondary text; reading copy 16px;
> real touch targets 44px. Core red remains marks, focus and indicators. Existing
> loaded brand fonts are verified (F07 rejected); do not replace them.
>
> **F19 unresolved upstream contradiction:** §19.1 explicitly permits Flow active
> sidebar hue text on hue-soft, while §3.8 and AUTHORITY's pending-adoption list
> require ink labels. Preserve the valid explicit Flow contract pending canonical
> reconciliation; this is not an established product defect. Keep module hues,
> pill buttons, stage-light mark and red-active mobile navigation.
>
> Offline intake is device-local and scoped to account/organisation/project and
> operation. Pending is not committed success. Permission checks, fulfillment and
> durable replay receipts commit atomically on the server. The public offline
> shell never reads protected data or scan storage.

# Design System — RVLT Flow

## Product Context
- **What this is:** Live-event production operations software — jobs, crew, warehouse, equipment, compliance
- **Who it's for:** Production company ops staff (bump-ins, check-out/in, prep), project managers (quotes, dockets, crew), owners (dashboard, reports)
- **Space/industry:** Live events / AV production operations. Feels closer to ServiceTitan, Jobber, or Buildxact than to CurrentRMS.
- **Project type:** Data-heavy web app running dark espresso. Tables, job command centres, warehouse scanning, PDF dockets, scheduling, compliance.

## Aesthetic Direction
- **Direction:** Field Premium — sharp, premium, practical, slightly dry. Fun where it helps. Never decorative at the cost of clarity.
- **Mood:** A well-run production company's ops room: confident, fast, a bit irreverent. Linear's precision meets backstage energy.
- **Key visual language:** Dark espresso surfaces, single red accent (RVLT red), off-white warm text, hard offset shadows, 2px outlines, BC Alphapipe display moments
- **Anti-patterns (never do):**
  - Any colour accent other than RVLT red (no teal, purple, blue accents)
  - Gradients on any surface or accent element
  - Soft blurred SaaS shadows (use hard offset shadows)
  - Generic SaaS dashboard language ("Manage your X directory")
  - Personality copy, mascots, or Kalam font in alert/compliance/overdue/conflict contexts
  - Full-row background tints on table hover (use left-edge indicator)
  - 7-column stat card grids (use a bounded bento grid of individually-bordered tiles,
    max 4 per row on desktop — see "Dashboard Layout" below)
  - Floating-card-in-space login (use split-panel with brand mark)
  - Centered-everything layouts
  - Placeholder emoji or purely decorative icons
  - **ALL-CAPS / uppercase text** (§5.2 — sentence case everywhere; uppercase is the rejected industrial misfire)
  - White text assumed on coloured fills (§3.7 on-fill rule — use `text-dark`, never assume white)

## The owner's UI/UX standard: a surface answers, it never dumps

**This is the owner's standard for every screen (2026-12-10), and the first thing a design review or UX sweep
checks.** A page that shows everything it knows, with nothing saying what matters, is a defect even when every
number on it is right. The Finance tab before the Ledger layout (PR #1503, FEATUREDOCS/66) is the reference
failure: four tiles that repeated each other, a Quotes / Invoices switch, three stacked banners, every verb as a
button on every row. Its Ledger layout is the reference fix.

A surface meets the standard when:

1. **It answers one question first.** The top of the page says the state in words, with one figure where money
   or a count is the point (`Overdue $168.58`, `Paid in full`), not a grid of equal-weight numbers.
2. **It says the next step, once.** One sentence and one primary verb (`Mark accepted`, `Record payment`).
   A page with nothing to do says so (`Paid in full. Nothing to do.`) rather than showing idle buttons.
3. **Every fact appears once.** If the headline says it, a tile, a banner and a row caption don't repeat it.
   Two places for one number is two numbers that can disagree.
4. **One list, not a switch.** Related records (quotes and invoices) are one list in a sensible order, not tabs or
   segmented switches that hide half the story.
5. **Detail is folded, not deleted.** Breakdowns, history and the arithmetic behind a figure live under a
   disclosure (`What makes up $337.15`) or on the tab that owns them, closed by default.
6. **Verbs are scarce.** A row shows at most the one or two verbs it is actually for; the rest go in ⋯. A verb
   that doesn't apply is absent (a paid invoice has no `Record payment`), never disabled.
7. **Warnings are one line where the decision is.** A notice sits next to the thing it is about and says what
   it means for the user (`v2 went out at the old price, so repricing means sending the client a new version`),
   never a stack of generic banners.
8. **It reads on a phone.** Rows stack (word, name and figure on the first line, facts under them, verbs wrapping
   below); nothing is crushed beside a button group or runs off the screen edge.
9. **It reads at a glance.** Someone landing on the page can tell what it is about and what state it is in without
   having to focus: one clear subject per region, strong hierarchy (one thing big, the rest quiet), whitespace
   between groups, and no wall of equal-weight lines or links. If you have to read every line to know what the page
   is telling you, it fails. Home, the job Overview and the job Logistics tab are the owner's named examples to fix.

When reviewing or sweeping, re-check pages that were already checked against this standard, not just new ones:
a page can be correct and consistent with the design tokens and still be an info dump.

### Record cards, one size smaller (2026-12-11, owner): the kit every card surface is built from

The owner compared the flat asset page with the carded job Finance tab ("so much easier to read") and asked for
every info page to read like Finance, with one note: the cards were "a bit too big, we are not babies". So every
card surface, the four already shipped included, is built from ONE kit, `src/components/ui/record-cards/`, at one
step under the first cards, and no page sets a card's padding, border, headline or figure size itself.

| Piece | File | Spec |
|---|---|---|
| `RecordCard` | `card.tsx` | `--r` radius, **1px** border; `default` (hairline, `bg-card`), `lead` (the top "where is this, what next" card: `line-2` hairline + the hard `--sh-card` shadow), `inset` (`bg-paper-2`, a checklist or next step). Padding **16px phone, 20 × 16px desktop**; `flush` for edge-to-edge rows (each row pads itself with `CARD_PAD_X`). |
| `CardStack` | `card.tsx` | The column of cards: **12px** gap on a phone, **16px** on desktop. |
| `CardLabel` · `CardTitle` | `card.tsx` | The muted 12px word above a headline (`Now`, `Next`); a card's 15px bold title (`Before the gear leaves`, `Out now`, a day). |
| `CardHeadline` | `card.tsx` | The one sentence, `t-card-headline`: **22px**/800 Archivo (20px on a phone). Was `t-display` 32px. |
| `CardFigure` | `card.tsx` | The one big figure, `t-card-figure`: **28px**/800 Archivo, tabular (24px on a phone). Was 32–44px. |
| `CardDetail` | `card.tsx` | The quiet line under a headline: 14px `ink-2`. |
| `CardWithVerbs` | `card.tsx` | Headline left, verbs right, wrapping under on a narrow screen. Verbs inside a card are `size="sm"`: at most one red primary and one quieter verb. |
| `NoticeCard` | `card.tsx` | A problem's own tinted card: 3px left rule (`warn` / `t-out`), 14px sentence, its one fix. Absent when nothing is wrong. |
| `CardTextButton` · `CardTextLink` | `card.tsx` | Quiet 14px `text-link` verbs (`Edit dates`, `Finance ›`), `tap-area` on a phone. |
| `CardFold` | `card.tsx` | A folded 13.5px muted line (`6 checks clear ▸`), closed by default. |
| `ChecksCard` · `CheckRow` | `checks.tsx` | Title + count word (`· 1 to sort`, red when one blocks, amber otherwise, green `all clear`), a quiet mono tally on desktop, failing rows (dot · finding · muted detail · fix word, the whole row the button, three shown then `and n more ›`), clear checks folded. Rows are derived by the page (`readinessVerdict`, `assetHealth()`). |
| `FactGrid` · `FactCard` | `facts.tsx` | Each fact once: on desktop a small card (12px label, ONE 15px bold value, a 13.5px muted line, one quiet link), 2 × 2 until there is room for the row; on a phone one `label … value` list in one card. A missing fact is muted (`No venue yet`) with its fix, never a dash. |
| `DetailCard` | `facts.tsx` | A small label / value card (Identity, Technical, Compliance): 15px title, ruled 13.5px rows, label muted left, value right; a blank value is omitted and an empty card is absent. `columns={2}` splits the rows from `sm`. |
| `RailFact` | `facts.tsx` | One fact in a record's context rail (every tab but Overview): a 12px sentence-case label over 13.5px lines. The rail prints the SAME derived facts the Overview's cards do. |
| `StageStrip` | `stage-strip.tsx` | A record's stages as short 4px bars with word and value under each; the current one ringed (red when it is the problem). Two per row on a phone. |

The job's Tasks & notes and Versions tabs joined the kit later the same day (owner: "the same treatment"): each Tasks &
notes section is a card titled `Tasks` · `Files` · `Notes` · `Discussion` with its counts as a muted caption beside the
title; Versions leads with a `Live version` card (the live version's name and what following it means) above ONE flush
card holding the dated list, and a row's facts print only on the row.

Body text in a card is 14px (`text-ui-text`), captions 12–13.5px (`text-caption`, `text-table-cell`). The two type
tokens are the only additions (`globals.css`); everything else is the existing ramp. The page `h1` rule
(`t-page-title`) is unchanged: a card headline is never the page's `h1`.

## Typography

### Type Stack
| Role | Font | CSS var | Notes |
|------|------|---------|-------|
| Display / Hero | Archivo | `--font-display` | Self-hosted (Google Fonts origin). Bold geometric — the intentional display choice. |
| UI / Body | Hanken Grotesk | `--font-sans` | Self-hosted (Google Fonts origin) |
| Wordmark | Baloo 2 | `--font-wordmark` | Self-hosted (Google Fonts origin) — RVLT wordmark/brand moments only |
| Annotations | Kalam | `--font-hand` | Self-hosted (Google Fonts origin) — **only** in empty states and annotation moments |
| Data / Code | Geist Mono | `--font-mono` | Self-hosted (Google Fonts origin) — numbers in tables, asset tags, IDs |

### Type Scale
| Class | Size | Weight | Tracking | Line-height | Usage |
|-------|------|--------|----------|-------------|-------|
| `t-display` | 32px | 800 | -0.035em | 1.1 | Page hero moments, BC Alphapipe |
| `t-page-title` | 24px | 800 | -0.02em | 1.2 | **The page `h1`** — Archivo, every RVLT app (rvlt-designlanguage v1.2.0) |
| `t-title` | 20px | 700 | -0.02em | 1.2 | Modal, dialog, card and section titles |
| `t-heading` | 14px | 700 | -0.01em | 1.3 | Section headings |
| `t-body` | 13.5px | 400 | 0 | 1.55 | Body text |
| `t-small` | 12px | 500 | 0 | 1.4 | Labels, supplementary |
| `t-micro` | 11px | 500 | 0.005em | 1.3 | Captions, hints — minimum size |
| `t-overline` | 11px | 600 | 0.02em | 1.2 | Section labels — **sentence case, never uppercase** (§5.2) |
| `t-data` | inherit | — | — | — | + `font-variant-numeric: tabular-nums` |
| `t-mono` | 12px | 400 | 0 | 1.4 | Geist Mono for IDs, tags, counts |

### Theme Text Utilities (from `@theme inline` — use these in components)
| Class | Size | Usage |
|-------|------|-------|
| `text-page-title` | 24px | Page-level headings |
| `text-section-header` | 18px | Section headings within a page |
| `text-card-title` | 15px | Card headings |
| `text-reading-body` | 16px | Long-form content |
| `text-ui-text` | 14px | Standard UI text, labels |
| `text-table-cell` | 13.5px | Table row content |
| `text-caption` | 12px | Captions, meta |
| `text-badge` | 11px | Badge / pill labels |
| `text-button` | 14px | Button labels |

The `.t-*` classes in `globals.css` (`t-display`, `t-title`, etc.) are app-level composites that set font-weight and font-family too. Use theme utilities for size-only overrides; use `.t-*` classes for full text role presets.

### Type Rules
- **Absolute font-size floor: 11px.** Never render text smaller. App ramp: 11 / 12 / 13.5 / 14 / 15 / 16 / 18 / 24 / 38px (38px = the one bright hero `Stat` figure only). A badge, kbd hint, avatar initial or thumbnail initial is `text-badge` (11px), never `text-[9px]` / `text-[10px]`; the only exceptions are the tablet rail's 10.5px item label and printed artefacts. `src/lib/__tests__/type-floor.test.ts` fails on a new one (and on `uppercase`).
- **§5.2 No ALL-CAPS — sentence case everywhere.** Uppercase / `text-transform: uppercase` is banned. Section labels, overlines, badges, nav headers: sentence case. (Uppercase was the rejected "industrial" misfire.)
- Page titles: `t-page-title` (24px/800 Archivo) — `PageHeader`, `ListPage`'s head and every page `h1`; the count after it is `HeadCount` (muted mono, `Jobs 38`, the floor too). Never `text-2xl font-bold` (or `text-page-title font-semibold`) scattered inline: `page-title-h1.test.ts` fails on it. `t-title` (20px/700) is for dialogs, cards and sections.
- Section overlines: `t-overline` (11px/600, sentence case, `muted` color) — or use the `SectionHeader` component
- Asset tags, IDs, quantity counts: `t-mono` (Geist Mono, `muted`)
- A figure inside a card headline or value (`99 stored here`, `$809 to replace`, a supplier's spend) is `t-data` (tabular figures at the card's own size), never `t-mono`: `t-mono` sets 12px and shrinks the number under its own sentence
- Annotation moments (empty state captions, handwritten callouts): Kalam only
- Financial/numeric columns: always `tabular-nums`

## Color

### Approach
Dark espresso is the default app surface (`--paper: #141210`). Light "Paper" mode (`.light`) is opt-in. The single accent is RVLT red (`--red: #E0363D`).

**Token source of truth:** `globals.css` generated from the RVLT registry (`https://rvlt-labs.github.io/rvlt-designlanguage/r/theme.json`), design language **v1.2.0** — `RVLT-Labs/rvlt-designlanguage` is the master for every RVLT product. Do not edit by hand — reinstall via `pnpm dlx shadcn@canary add .../theme.json` when tokens change.

### Canonical Token Names (espresso dark `:root`)
| Token | Value | Tailwind class | Usage |
|-------|-------|----------------|-------|
| `--paper` | `#141210` | `bg-paper` | Page background |
| `--paper-2` | `#1A1613` | `bg-paper-2` | Secondary surface |
| `--card` | `#211C17` | `bg-card` | Cards, panels |
| `--elev` | `#2A241D` | `bg-elev` | Elevated, dropdowns |
| `--ink` | `#F5EFE2` | `text-ink` | Primary text |
| `--ink-2` | `#CDC4B2` | `text-ink-2` | Secondary text |
| `--muted` | `#9E9483` | `text-muted` | Muted/labels |
| `--faint` | `#6E665A` | `text-faint` | Disabled/placeholders |
| `--line` | `#332C24` | `border-line` | Subtle dividers |
| `--line-2` | `#473E32` | `border-line-2` | Default border (= `--border` on dark) |
| `--red` | `#E0363D` | `bg-red` / `text-red` | RVLT primary red |
| `--red-700` | `#B21F26` | `bg-red-700` | Red shadow/hover |
| `--red-soft` | `rgba(224,54,61,.16)` | `bg-red-soft` | Red tint bg |
| `--ok` | `#4FD888` | `text-ok` / `bg-ok` | Success/available |
| `--ok-soft` | `rgba(62,207,122,.14)` | `bg-ok-soft` | Success bg tint |
| `--warn` | `#EBA53A` | `text-warn` / `bg-warn` | Warning/amber |
| `--warn-soft` | `rgba(235,165,58,.15)` | `bg-warn-soft` | Warning bg tint |
| `--t-out` | `#F26F73` | `text-t-out` | Overdue/timed-out |
| `--out-soft` | `rgba(224,54,61,.18)` | `bg-out-soft` | Overdue bg tint |
| `--rep` | `#B6AC9A` | `text-rep` | Neutral/returned |
| `--rep-soft` | `rgba(158,148,131,.14)` | `bg-rep-soft` | Neutral bg tint |
| `--blue` | `#5B8DEF` | `text-blue` / `bg-blue` | Info |
| `--blue-soft` | `rgba(91,141,239,.15)` | `bg-blue-soft` | Info bg tint |
| `--sh-card` | `0 3px 0 #0C0A08` | `shadow-[var(--sh-card)]` | Default card shadow |
| `--sh-hover` | `0 7px 0 #0C0A08` | `shadow-[var(--sh-hover)]` | Hover lift shadow |
| `--sh-stk` | `2px 4px 0 rgba(0,0,0,.5)` | `shadow-[var(--sh-stk)]` | Hard stroke shadow |
| `--scrim` | `rgba(14,12,10,.66)` | `bg-scrim` | Modal backdrop |
| `--select` | `rgba(224,54,61,.20)` | `bg-select` | Selected row background |
| `--link` | `#5B8DEF` (= `--blue`) | `text-link` | Link text — always blue, never red |
| `--cream` | `#F5EFE2` | `bg-cream` | Cream tier / editorial highlight surface |
| `--cream-ink` | `#1D1A15` | `text-cream-ink` | Text on cream surfaces |

**Only these names render.** Tailwind emits nothing for a colour utility with no `--color-*` token, so a dead name fails Never hand-mix a colour in an arbitrary class (`text-[oklch(…)]`, `bg-[#…]`) either: it skips the theme (and its light mode); `theme-colour-classes.test.ts` fails on both.
silently: the element inherits its parent's colour. The pre-RVLT names (`fg`/`fg-2`/`fg-3`/`fg-4`, `bg-surface`,
`bg-inset`, `bg-elevated`, `success`, `warning`, `error`, `danger`) are gone: write `ink` / `ink-2` / `muted` / `faint`,
`card` / `paper-2` / `elev`, `ok`, `warn`, `red-text` (words) or `red` (fills, rules). Red words are always `red-text`.
`src/lib/__tests__/theme-colour-classes.test.ts` fails on any of the old names.

### Module Hues (§3.7) — for nav badges, module wayfinding
Eight named hues assigned to modules. **Red is never a module colour.** Each module gets one hue; use its soft fill for backgrounds.

| Module | Token | Soft fill |
|--------|-------|-----------|
| Home / Jobs | `--blue` / `bg-blue` | `bg-blue-soft` |
| Crew | `--purple` / `bg-purple` | `bg-purple-soft` |
| Gear / Assets | `--amber` / `bg-amber` | `bg-amber-soft` |
| Warehouse | `--teal` / `bg-teal` | `bg-teal-soft` |
| Test & Tag | `--teal` / `bg-teal` | `bg-teal-soft` |
| Maintenance | `--coral` / `bg-coral` | `bg-coral-soft` |
| Schedule | `--green` / `bg-green` | `bg-green-soft` |
| Finance | `--green` / `bg-green` | `bg-green-soft` |

This table matches `app-sidebar.tsx` (decision 2026-10-19: the code is right). Clients, Suppliers and the other secondary rail items carry no module hue. `--pink` and `--lime` complete the avatar / data-viz set only.

The same hue palette is used for avatar colours (8 deterministic hues, never red). Data-viz series order: blue → amber → green → purple → coral → teal → pink → lime. Red is reserved for threshold indicators only.

### §3.7 On-Fill Text Rule
**Never assume white text on a coloured fill.** Text sitting on any categorical/module fill (badge, patch, shift bar, avatar):
- Dark theme: `text-dark` (the espresso near-black `--dark`)
- Light theme: `text-primary-foreground` — **except** amber and lime fills, which always use `text-dark` (their luminance fails white)
- The `--red` primary fill is the one exception: it uses `text-white` / `text-primary-foreground` (`#fff`) in both themes
Use `PersonAvatar` and `FeaturePatch` components, which encode this rule internally — don't hand-roll on-fill colours.

> **Accessibility note (accepted):** white on the `--red` fill lands at ~4.41:1 — just
> under the WCAG-AA 4.5:1 floor for normal text — and red-on-dark text is lower still.
> This is **accepted as a deliberate brand trade-off**, not an oversight: the palette is
> not re-toned. It is recorded as a dated POLICY.md §15 exception (`docs/exceptions.md`,
> R-8.1.7) and the axe gates baseline the `color-contrast` rule accordingly. Status is
> still encoded by colour **and** label (never colour-only), so meaning never depends on
> the contrast delta. Revisit if the brand red is re-toned.

### §1 Red Disambiguation Rule
**Two distinct red values for distinct meanings:**

| Token | Value | Treatment | Meaning |
|-------|-------|-----------|---------|
| `--red` | `#E0363D` | Solid fill `bg-red text-white` | **LIVE / ACTIVE / IN-USE** — CHECKED_OUT, ON_SITE |
| `--t-out` | `#F26F73` | Tinted `bg-out-soft text-t-out` | **PROBLEM / OVERDUE / FAILED** — CANCELLED, T&T FAILED, overdue returns |

`--red` = the RVLT brand red (saturated, energetic). `--t-out` = the timed-out/overdue semantic (lighter, warmer — distinct at a glance). Do not mix them.

**Personality and alerts:**
- Personality copy, mascot (`FlowMascot`), and `--font-hand` (Kalam) are **BANNED** in: alert notices, compliance warnings, overdue states, T&T failure states, conflict alerts, destructive action confirmations
- They ARE allowed in: empty states, onboarding moments, zero-state dashboard, positive completions

### Light Mode ("Paper" — opt-in)
Add `.light` class to `<html>` to switch. Paper uses `--border: var(--ink)` (full-ink 2px outlines — the RVLT outline aesthetic on light). Same semantic tokens, lighter surface primitives. **Retoned 2026-10-19** so every text pairing passes 4.5:1: `--ok`/`--green` `#007D36`, `--warn` `#9B5F00`, `--rep` `#706857`, `--blue`/`--link` `#2A65D0`, `--muted` `#665E4F`, `--faint` `#756B58`, `--coral` `#C25524`, `--teal` `#0E847C` (white on fill ≥4.5), `--lime` `#73911B` (dark ink on fill ≥4.5). The dark theme is unchanged. The app ships dark by default; light mode is available via `ThemeProvider`.

## Spacing
- **Base unit:** 4px
- **Scale:** 4, 8, 12, 16, 20, 24, 32, 48, 64
- **Page padding:** 24px desktop, 16px mobile (+ safe-area insets)
- **Component internal padding:** 12–16px
- **Between form sections:** border separator (not whitespace)
- **Between page sections:** 24–32px
- **Form fields:** 3px gap label→input, 14px between fields
- **Table cells:** 10–12px padding

## Layout
- **Max content width:** 1080px for content zones, full-width for tables and warehouse screens
- **Grid:** `grid-cols-2` for forms, `grid-cols-4` for stat metrics
- **Sidebar:** 220px fixed width at >= 1024px (collapsible to a 72px rail with ⌘B, remembered); the 72px icon rail is automatic at <= 1023px (UX unification D67, Phase 0) and on a touch screen up to 1279px (iPad landscape: a 220px sidebar left too little for the job tables; mobile audit 2026-12-13)
- **Responsive:** See §15 (Mobile Rules)

## Border Radius
Token source: `--r: 14px`, `--r-lg: 20px` (from theme.json). RVLT components are intentionally rounded.

| Token | Value | Tailwind | Usage |
|-------|-------|----------|-------|
| `--r` | `14px` | `rounded-[var(--r)]` | Buttons, inputs, cards, badges — default |
| `--r-lg` | `20px` | `rounded-[var(--r-lg)]` | Modals, large panels, dialogs |
| pill | `9999px` | `rounded-full` | Avatars, toggle pills |
| `--radius` | `0.875rem` | (shadcn alias = `--r`) | shadcn component default |

Note: the shadcn registry button/card/input components use `--radius` (14px) by default. Do not override to smaller values.

There is no `--r-md` or `--r-pill`: a `rounded-[var(--x)]` naming an undefined token renders square corners with no error. `theme-colour-classes.test.ts` fails on any `[var(--x)]` class whose variable nothing defines.

## §2 Shadows — Hard Offset Style
RVLT Flow uses **hard offset shadows** (no blur). This is the primary visual texture distinguishing it from generic SaaS dashboards.

Use the registry token names — do not hardcode shadow values:

| Token | Value | Usage |
|-------|-------|-------|
| `--sh-card` | `0 3px 0 #0C0A08` | Default card resting shadow |
| `--sh-hover` | `0 7px 0 #0C0A08` | Card on hover (lifted) |
| `--sh-stk` | `2px 4px 0 rgba(0,0,0,.5)` | Hard stroke shadow (buttons, small elements) |
| `--sh-halo` | `0 3px 0 var(--red-700), 0 0 28px rgba(224,54,61,.5)` | Red halo (primary button active state) |
| `--lit` | `inset 0 1px 0 rgba(255,253,248,.14)` | Inner top-edge highlight |

## Motion
- **Easing:** `cubic-bezier(0.2, 0, 0, 1)` — fast start, gentle settle
- **Duration:** micro(100ms) short(150ms) medium(200ms) long(300ms)
- All animations must respect `prefers-reduced-motion`. Degrade to opacity-only.

| Pattern | Duration | Usage |
|---------|----------|-------|
| Button press | instant | scale(0.97) feedback |
| Page transition | 200ms | Fade between pages |
| List stagger | 30ms/item | Sequential item entrance |
| Toast enter | 300ms spring | Slide from right |
| Status change | 150ms | Colour crossfade |
| Surface lift | 200ms | translateY(-1px) + shadow escalation |
| Danger escalate | 200ms | Muted → filled red on hover |

Motion utilities live in `@/components/ui/motion`: `FadeIn`, `StaggerList`/`StaggerItem`, `SurfaceLift`.

## Component Patterns

### Surfaces
- **Surface:** `bg-card + border-radius: 8px + shadow-xs + 1px border ring` — distinct content blocks
- **Surface-inset:** `bg-paper-2 + border-radius: 6px` — recessed content
- **Surface-interactive:** Surface + `transition: all 0.2s` + hover: shadow-sm + translateY(-1px)
- Use surfaces only for semantically distinct content blocks. NOT for every form section.

### Buttons
- **Primary:** Solid RVLT red (`bg-primary`), `text-primary-foreground`, hard offset shadow, inner highlight
- **Secondary:** Espresso surface with `2px outline` border; fills slightly on hover
- **Ghost:** Text only with underline reveal on hover
- **Danger:** Starts muted (outline + text), escalates to filled red on hover (progressive disclosure)
- **All:** `scale(0.97)` on press

### §9.1 Required States — Every Interactive Element
Every button, input, link, menu item, tab, etc. must carry:
- **Focus:** `focus-visible:ring-2 focus-visible:ring-red focus-visible:ring-offset-2 focus-visible:ring-offset-paper`
- **Disabled:** `disabled:opacity-45 disabled:cursor-not-allowed`
- **Motion:** any looping/active animation guarded by `motion-safe:` (respects `prefers-reduced-motion`)
- **Invalid (inputs):** `aria-invalid` drives the error ring — never colour-only

Registry components encode these already. Hand-built interactive elements must replicate them.

### Avatars / People
Always use `PersonAvatar name="…"` for any crew/person display. It derives a deterministic hue from the name hash (one of the 8 module hues, never red) and renders AA-safe initials per the §3.7 on-fill rule. Never hand-pick avatar background colours.

### Status Indicators
_Rewritten per UX unification D91 (2026-11-17)._ Status is a **dot and a word**, never a filled pill: `StatusWord` (`src/components/ui/status-word.tsx`) renders a `StatusValue` (`{ label, intent, outline? }`).
- **Dot + word:** 7px dot, then the status word in the intent's text colour. Colour AND label always (§3.3), never colour-only.
- **Colours come only from `intentStyles`** in `status-colors.ts`. Nothing maps a stage to a class itself; a gear stage goes through `gearStageValue(stage)` (words from `vocabulary.ts`, intent from the `gearStage` category).
- **Out = a red dot** (solid red is reserved for live: CHECKED_OUT, ON_SITE; an Accepted quote is green, never the red of Declined beside it, owner 2026-12-09). Returned = amber, De-prepped = green, Prepped = blue, To pick = neutral (D2). A JOB at `RETURNED` takes the same amber (`projectStatusIntent` reads `gearStageIntent.returned`), never red: back is not live and not an error.
- **Closed is an outline dot** (neutral ring, no fill), the one stage that is not coloured (D2).
- **Error/problem** is the tinted red intent (`error`: CANCELLED, overdue, conflict), still a dot and a word.
- **Deprecated:** the filled pill (`StatusIndicator variant="pill"` in `status-indicator.tsx`). The default dot variant of that component now delegates to `StatusWord`; its 46 consumers migrate surface by surface and the pill variant is removed when the last one has (R-4.4).
- **Never:** filled pills, plain coloured rectangles, badges without a semantic mapping.

### Row primitives (UX unification §5)
All live in `src/components/ui/`; types in `src/lib/primitives/types.ts`.
- **`LineRow` / `LineRowList`:** one row for every list. Desktop is a table row with the parent-chosen facts as columns; phone is a 60-64px card (facts folded into the subtitle, a count column (`countNoun`) taking its noun: `2 open orders`, never a lone `2`, while any other bare number, a job number, folds as it is; a Status column repeating the card's own status word never folds in; a blank fact (dash-only or empty text, null money) never folds in either, and on desktop prints ONE plain `—` in `ink-2` whatever its kind (a blank money cell is not a narrower mono dash); first qty/money on the right, 22px checkbox, ⋯ always visible at 40px, D39). Children are 44px with no actions. The whole row opens. Calm: hairlines, no card chrome, flags as dot-words, tags muted mono. **The checkbox** is the one `Checkbox` (prototype `.cb`): a 15px square, 4px radius, 1.5px control-line border on `paper-2`, ink-2 border on hover, action-red fill with a white tick when on; 22px / 6px radius on a phone; the 44px root is only the hit region. One fixed 48px select column holds the header, top-level row and section-head boxes so they line up. **Hierarchy — a heading never looks like an item:** a category / case head (a depth-0 section) is a `card` band under a `line-2` rule, semibold title, the count in an `elev` pill, a little taller than a row (desktop and phone). A **container** (a kit row, a Project Group or sub-hire head) is a semibold title led by its kind icon (`Package` · `Layers` · `Truck`, muted, 16px); a group / sub-hire head is a line in its category (hairline, no band, box in the select column). **Nesting:** a nested row (kit member, accessory, a group's member) steps in one 28px step per depth (phone 36px) WITH its box: the box moves out of the select column into the title cell, after a 1px `line-2` guide rail (`NestRails`) that hangs under its parent's box; a row with nothing to tick keeps the box slot empty so titles align; its words are quieter (ink-2, regular; an accessory keeps its circle after the box). The sub-line sits under the title text, not under the controls. **On a phone the title owns its line:** a row's kind tag and flag words lead its sub-line, and a head's kind tag, note and flags sit under its title, so a 375px card never cuts the name to `A…`. On desktop a flag never crushes the title either: in a column too narrow for both, the flag words wrap under the title (`TTP00001` over `job overdue`, never `T… job overdue`). A flag or sub-line that only repeats a desktop column is phone-only (`RowFlag.phoneOnly`, `subtitleOnPhone`; a head whose sub-line is only partly a column gives the phone its fuller `phoneSubtitle`). **Kind tags** (`RowKindTag` → `KindTag`): a quiet muted word after the title (`Kit`, `Group · n`, `Sub-hire`, `Custom`), no fill or border, as the prototypes render it; kinds differ by their word and by structure (group members indent under the group, kit members print "in kit"), never by hue. **One line, the item truncates:** the item (title) cell fills the row and ellipsises (`max-w-0 w-full`, floor 10rem); qty / money / availability facts and the status word never wrap; a start-aligned column straight after an end-aligned one opens with a wider 24px gap (`columnClass`), so a right-aligned count and a left-aligned date never meet as `— —`; a column marks the rest of its cells one-line with `FactColumn.nowrap` (and takes a min width via `FactColumn.className`); the `tag` cell is one line, 10-16rem, ellipsis with the full text as its title. A list's search placeholder fits its 288px box without clipping (about 230px of text): name two or three fields (`Search name, maker or SKU`), never a sentence cut at `accoun` (`list-search-placeholder.test.ts` holds every list to 34 characters). Free-text facts in a list (a place, a job name) print through `OneLineText` / `oneLineCells` (`list-cells.tsx`): one line, capped width, ellipsis, full text as the tooltip, never a three-line cell. On desktop `ListPage` wraps the table in its own `overflow-x-auto` frame (`data-slot="list-scroll"`) so a too-wide table scrolls rather than clipping the row ⋯. **Strips that scroll** (filter words, day chips, tabs) use the one `no-scrollbar` utility (`globals.css`), never a visible grey track; a strip or nav with more past its end fades that edge (`useScrollClip` + `SCROLL_CLIP_FADE`). A list row with no photo shows the prototype's `.thumb` tile (category initials in mono), never a broken-image glyph: Assets, Models and Kits all lead with the one `ListThumb` (`src/components/media/list-thumb.tsx`).
- **Row slots (additive, Phase 1c):** `LineRowData.cells` overrides a column's fact on desktop (parent and child rows; phone ignores it and opens the row). `LineRowList` takes `wrapRow(row, el)` (attach a sortable/droppable ref to the `<tr>` or phone card) and `dragHandle(row)` (desktop, in the title cell before the chevron; faint, shown on row hover, `row-grip.ts`); neither imports a DnD library. **`LineRowSection`** is a section head, not a row kind: title, mono count, derived subtotal (`null` = blank), flag dot-words, optional ⋯, collapse and a tri-state "tick all" box driven by the caller; a full-width `<tr>` on desktop, a hairline head on phone; `wrapSection(el)` for a droppable. `LineRowList` takes flat `rows` XOR `sections` (`{ section, rows, collapsed?, onCollapsedChange? }[]`): one table, one header, each head followed by its rows in the same `<tbody>`, collapsed sections hide their rows (collapse is list-owned unless `collapsed` is passed). Feed `useRowSelection` with `visibleRowIds(sections)` so shift-range and select-page cover visible rows across sections; the section's tri-state stays caller-driven.
- **Row slots (additive, Phase 1c; 2a additions):** `LineRowData.cells` overrides a column's fact on desktop (parent and child rows; phone ignores it and opens the row). `LineRowList` takes `wrapRow(row, el)` (attach a sortable/droppable ref to the `<tr>` or phone card) and `dragHandle(row)` (desktop, in the title cell before the chevron; faint, shown on row hover, `row-grip.ts`); neither imports a DnD library. **`LineRowSection`** is a section head, not a row kind: title, mono count, derived subtotal (`null` = blank), flag dot-words, optional ⋯, collapse and a tri-state "tick all" box driven by the caller; a full-width `<tr>` on desktop, a hairline head on phone; `wrapSection(el)` for a droppable. `LineRowList` takes flat `rows` XOR `sections` (`{ section, rows, collapsed?, onCollapsedChange? }[]`): one table, one header, each head followed by its rows in the same `<tbody>`, collapsed sections hide their rows (collapse is list-owned unless `collapsed` is passed). Feed `useRowSelection` with `visibleRowIds(sections)` so shift-range and select-page cover visible rows across sections; the section's tri-state stays caller-driven. **`LineRowListSection.headless`** renders a section's rows with no head (loose lines that continue the previous block in a user-ordered list; `section` only supplies the id). **`LineRowData.selectable: false`** renders no checkbox and drops the row (and its children) from `visibleRowIds` (so shift-range and select-page never touch it): for derived rows the bulk verbs must not act on, e.g. a sub-hire order's lines.
- **Text rows (`LineRowData.kind: "text"`) and the section sub-line:** a text row is the operator's own words between the lines (an Equipment text line, `Stage left`). It reads as a note, not a record: the words run the full width of the row in `ink-2`, regular weight, `text-ui-text`, and they WRAP (never truncate). There is no fill, select box, cells, kind tag, flag or chip; the select column stays empty so the words line up with the titles above. The grip and the ⋯ are those of any row. Nested (inside a group) it hangs off the group's rails with an empty box slot, exactly where a member's box sits. On desktop the words are an inline editor (`titleNode`); on a phone the row is a quiet `min-h-11` line and a tap opens its edit dialog (never the `RowEditorSheet`). A text row is never in `visibleRowIds`, so shift-range, select-page and the section's tick-all never reach it. **A category's subtitle** is its section head's `subtitle`: one muted line under the name (the same slot a group head uses for `$700 less $200`), sentence case, no tag or icon; documents print it the same way under the section heading.
- **`ActionMenu`:** renders an `ActionMenuSpec` as a dropdown on desktop and a 48px-item `BottomSheet` on phone. Fixed group order, danger last and red, a destructive confirm through `Dialog`, one sub-level, E/M/D shortcuts while open. An action that does not apply is absent from the spec, never disabled. Specs come from builders in `src/lib/row-actions/`.
- **`StatusWord`:** see Status Indicators.
- **`StageFilter`:** stage counts as underlined words with mono counts; controlled; scrolls sideways on phone. For STAGE
  counts only (the warehouse job page, the floor's phone stage chips): a scope or segment row (the floor's `Today · This
  week · Mine · All`) is the list pages' `ListSegments`, ink underline and sans counts, so one page never shows two looks.
- **State glyphs (`StateGlyphIcon`):** one 18px icon per `StateGlyphKey`, with a tooltip, identical everywhere.
- **`BottomSheet`:** the one phone sheet (Radix Sheet, 48px items, safe-area inset).
- **`AddBar`:** a command-style input docked under a list. Typing searches the caller's sources at once, kind chips are words (not pills), Enter adds with the caller's smart defaults, a second Enter on the same result opens the row editor. Generic: Equipment (Gear · Kit · Sub-hire · Custom · Sale) is a `kinds` config. Phone: a full-width `Add` button opens it in the `BottomSheet`. It owns no data; the existing add dialogs stay behind the row editor as "more options". **Browse-all mode** (`kinds={[]} browseAll`, Logistics' `+ Add`, the redesign 2026-12): no chips, the full menu lists on open with a section heading per result (`section`) and an optional leading glyph (`icon`); typing filters it. Logistics lists Services, then Templates, then `Add "<name>" as your own service`, and ONE pick creates and opens the row (no second Enter).
- **Logistics day cards (direction A, 2026-12):** one headline (`N services over D days` · the needs in red, or `· every crew call confirmed`) over one quiet line (venue once, Directions, the quote money). Then one card per day (`bg-card`, hairline border, `--r`): the head is the date in the display font, an amber load tag and the day's counts · charge (phone: charge only). A service row is one line on a fixed grid, select (hover-reveal, 18px) · When (`120px`, mono) · Service (15px semibold, one muted sub-line; `at <address>` only away from the venue) · People (names · role, red `n needed`, amber `n to offer`; the toggle for the folded crew panel) · Money (figure font; `internal`, never `$0`) · Status (`112px`, its own menu) · ⋯ (`32px`). A short fact never wraps. Phone: name + start time, then people + status; the where-line folds into the crew panel.
- **`FooterTotals`:** one muted line of caller-derived `TotalLine`s, once per tab, in the list footer. Never stored; a blank amount renders `—`, never `$0`.
- **`BulkBar`:** the one bulk surface (replaced `BulkActionBar`). Reads a selection (`count`, `clear`) and `BulkAction[]`: the label carries the count (`Force return 3`), danger verbs sort last and red and ask via `Dialog` when they carry `confirm`, a verb with `children` is a menu (`Set status ▾`), ✕ clears. Desktop is inline at the list footer; phone is portaled to `<body>` above the bottom nav and replaces the sticky primary. The portal dock is `PinnedAboveBottomNav` (exported from `bulk-bar.tsx`). It publishes its own height as `--pinned-dock-h`, which the shell's `main` (`data-slot="app-main"`) adds to its phone bottom padding, so the end of every page scrolls clear of a pinned bar; never add a per-page spacer for it. the warehouse job's `StageActionBar` (stage verbs for ticked rows, with a split `Prep ▾`) reuses it, and its phone row tap opens `JobRowSheet` (a `BottomSheet`: status + case, tags and count, accessories first, tick action, row menu under ⋯).
- **Checks** are the record-card kit's `ChecksCard` (`src/components/ui/record-cards/checks.tsx`, see "Record cards, one size smaller"): the verdict as the title, the failing rows each with one right-hand action, the clear ones folded. Presentational: the caller derives the rows (the asset page feeds it `assetHealth()`; a check that cannot run is `unknown`, a dashed dot, and never counts as clear). (`ChecklistSection` was deleted 2026-12-11.) **`SheetSection` / `SheetField` / `SheetMore`** (`sheet-parts.tsx`) are the parts a form sheet body is made of (bold section word + hint, a field with its inline error, `More details` collapsed on create and open on edit).
- **`FormSheet`** (`src/components/ui/form-sheet.tsx`, D62): the ONE shell for every `/new` and `/[id]/edit` form. Centred wide on desktop, a full-height bottom sheet on phone (16px inputs, safe-area footer, 44px targets). It owns chrome only: title + hint, scrolling body, sticky footer (Cancel, optional `addAnother` word slot, primary, optional `footerStart`) and the `Discard your changes?` confirm when `dirty`. Fields, schema and the ONE save are the caller's; pickers inside must be Radix. Optional money fields use `blankableNumber` (`src/lib/validations/blankable.ts`); an exact edit Undo uses `convex/lib/fieldEditUndo.ts` (before/after in the forward audit row, ids-only Undo, per-field compare-and-set, server window, author only, once).
- **`RowEditorSheet`:** the phone's full-row-tap editor on `BottomSheet`: qty stepper, price, discount `$ / %`, the derived total (the server's `computeLineTotal`, a preview only), an availability notice with a sub-hire shortcut, drill-ins (accessories, serials, notes), an optional `contextSlot` for row furniture a surface shows in its desktop `cells` (the Equipment tab puts the discussion badge and serial indicator there, with 44px `touch` targets) and the rest of the row's `ActionMenuSpec`. One `onSave(patch)` (changed fields only; a cleared price or discount is `null`, never `0`). 16px inputs, 44px targets.
- **`DetailHeader`:** the calm §6b header (D92): title, `StatusWord`, a small lock glyph with its menu; a meta line; one primary, `Documents ▾`, `Edit`, ⋯; a thin progress line (done ink, current red, upcoming hairline; only the current label on phone); one quiet strip slot for a non-live version. No chips; the version lives in ⋯ and under `V`. The warehouse variant replaces the meta line with the packer's facts (`Loads out · Truck · Packing`). `phonePrimaryBelowProgress` moves the primary full-width under the progress line on a phone (the job page uses it); `onDocumentsOpenChange` lets a caller load Documents entries on first open (`ActionMenu` `onOpenChange`). The job page builds its props in `src/lib/job-header.ts`; the lock glyph's menu always carries at least one item (an empty `ActionMenu` renders nothing, so the glyph would vanish).
- **Job Overview ("Verdict and one next step", approved direction A, 2026-12-11):** capped at 1080px, four blocks top to bottom. (1) The **Now** card (`overview/now-card.tsx`): `bg-card`, 2px `line-2` border, `--sh-card`; a muted `Now`, the job's state as one `t-display` sentence (24px on a phone; red `t-out` only when a blocker holds prep), the facts it rests on in `ink-2` (`v2 · $337.15 incl. GST · sent 10 Dec · valid until 9 Jan`), then at most two verbs on the right: an outline secondary and the one red primary (phone: the primary full width, the secondary a link under it). (2) **Before the gear leaves** (`paper-2` card): the head `· n to sort` (red when held, amber otherwise, green `all clear`) and a mono `6 of 7 ready` on desktop; each failing check a full-width row with a severity dot (red blocker, amber warning, dashed ring unknown) and its fix as a blue link (phone: a `›`, the whole row taps); the clear checks folded under `n checks clear ▸`. (3) **When · Where · Who · Money**: four quiet bordered cards (label, one 18px bold value, one muted line, one link); a missing fact is a muted value with its fix (`No venue yet` · `Add venue`); on a phone one bordered list of `label … value` rows. (4) **Recent** folded to one line (`Recent · last change 1h ago by Mel ▸` · `All activity ›`). No tiles, no margin, no badges. One red verb per screen: while the Now card shows its red primary, the job header's `Advance to …` renders as the quiet `line` button. The Finance tab does the same while its money line shows a red next step (`Mark accepted`, `Send quote`…); every other tab, and an Overview or Finance with no red primary, keeps it red.
- **`TabStrip`:** the ONE underlined-word tab strip with counts (`Equipment 44`, `Tasks & notes 9/14`) for job and record pages. Controlled, Radix keyboard nav (arrows, Home, End), scrolls sideways on phone.
- **`ScanDock` + `ScanStrip`:** one scan input (wedge + the existing camera `ScanButton`) with the active target inside it (`Packing into → LX-04 ▾`) and the mode words `Prep as I scan · Check only`; the strip lists the last scans (success with Undo, warning with Run check, error with Add & prep, neutral saved on device). Presentational: the single pipeline is Phase 3. The Scan page (`/scan`, Phase 16) uses the dock with no mode row (its `Check · Test & tag` stage words sit above it) and a camera that closes on a read, and the strip as **Last scans**: tag · name, verdict + mono time, Undo for 10 s (the save's own closure), row ⋯, and a row tap scans that tag again; 5 rows (3 on phone) then `Show n more · n left`.

### Tables
- **Headers:** `t-overline` (11px/600, **sentence case**), `muted`, no background
- **Rows:** 1px `border-top` separator, 10–12px cell padding
- **Hover:** Left-edge 2px red bar (opacity 0→1) + subtle `bg-elev` tint
- **IDs/tags:** `t-mono` (Geist Mono), `muted`
- **Values:** Right-aligned, `tabular-nums`, 500 weight
- **List pages (Jobs, Assets; `ListPage` over `LineRowList`):** head with title, one primary (a create verb
  leads with `+`: `+ New job`, `+ New client`, `+ Log maintenance`) and a
  ⋯; a calm segment strip with counts (underlined word, no pills); a toolbar of search, filter
  WORDS (`Status: 2 chosen ✕`, never chips), saved views and the view words (`Table · Board`,
  `Table · Grid`); sortable header words with `aria-sort`; flags are red dot-words, status is a
  `StatusWord`; money has no cents (the Equipment tab, which prints unit prices to the cent, gives a total its cents
  when it has them: `$37.50`, never a rounded `$38`). Footer `38 jobs · 1–25 ‹ 1 / 2 ›`. Empty states say
  "none yet" (with the next action), "nothing matches" (`Clear filters`), or, for an empty
  segment while All has rows, `Nothing in Expired` (`Show all quotes`) — never "none yet" then. Bulk replaces the
  sticky primary on phone (`BulkBar`, above the bottom nav). Phone shows cards with a 40px ⋯ and
  `Show 25 more`. The URL is the state.
- **Page-level view words (`headWords`, Crew `Planner  Timesheets`):** when one page has two
  views that are separate ROUTES, the words sit in the head before ⋯ and the primary (their own
  44px row on a phone), each a link, the current one ink with the ink underline the segment
  strip uses. They are not list params: `Table · Board` stays in the toolbar.

> _Corrected 2026-07-28 (#985 design review): this section previously read
> "`t-overline` (10px/700/uppercase)" and "`t-mono` (JetBrains Mono)" — both stale.
> 10px breaks the absolute 11px floor, uppercase is banned by §5.2, and the mono stack
> is Geist Mono (see Type Stack). The Type Scale and §5.2 are authoritative; this
> section now matches them._

### Forms
- **Layout:** Flat sections separated by `border-top`. No card wrapping per section.
- **Section title:** 13px/700, 12px description text below
- **Fields:** `grid-cols-2` default, 14px gap
- **Labels:** 11px/600, `ink-2`, 3px above input
- **Inputs:** Standard (bordered, red double-ring focus) or Minimal (bottom-border for settings)
- **Actions:** Right-aligned footer, secondary → primary left to right

### Notices/Alerts
- **Style:** Left-edge 3px accent bar + surface background. NOT full-background tint.
- **Colors:** Green (success), Amber (warning), Red (error), Blue (info)
- **NO personality copy in alerts.** No mascots, no Kalam, no irreverence. Operators need immediate clarity.

### Empty States
- **Icon container:** 44px, 2px solid border, hard offset shadow, 10px radius
- **Heading:** `t-heading` (14px/700)
- **Description:** `t-micro` (11px), `muted`. Domain-specific copy ("No assets checked out" > "No results found")
- **CTA:** Primary button when an action exists
- **Kalam annotation:** Optional — a handwritten-style caption below the description (Kalam, 14px, `muted`)
- **Mascot:** Optional — only in true zero-state (first-time, nothing yet created)

### Empty State Illustrations
SVG spot illustrations from `@/components/ui/spot-illustrations`:
- Monochrome red, 56px display size, `text-primary/60`
- Domains: assets, projects, crew, maintenance, calendar, documents, clients, kits, locations, notifications

### Skeleton Loading
- **Solid `--elev` pulse, no gradient.** (RVLT design rule — gradient shimmer is a SaaS anti-pattern)
- Use `<Skeleton />` from the registry — it uses the correct token and animation
- Match actual content layout shapes (circle for avatars, rounded rects for text/buttons)
- Minimum 200ms display to avoid flash

### Page Layout Templates
- **PageHeader:** `t-page-title` + optional description + action buttons. No "Manage your X" boilerplate.
- **ListPageLayout:** PageHeader + filters + DataTable + empty state
- **DetailPageLayout:** Breadcrumb + header with status + tabs + content
- **FormPageLayout:** PageHeader + flat form sections

### Detail Page Layout (2-column)
All detail pages (project, asset, model, kit, client, crew, supplier, maintenance, T&T) use asymmetric 2-column:
- **Left (~63%):** Main content with tabs
- **Right (~37%, 340px min-width, sticky):** Key facts, quick actions, activity timeline
- Sidebar sections: `border-b pb-4` separators, `SectionHeader` overline labels
- Responsive: sidebar stacks below on mobile (see §15)

### Dashboard Layout

**2026-12-11 — Home B, "Out, next, waiting on" (owner-approved; FEATUREDOCS/81). This supersedes everything
below, which is kept as history.** Home is one fixed page, the same for every member; the customizable
widget board, Customise mode and the page ⋯ are gone.
- **Header.** The viewer's date (`Friday 11 December`, muted 14px), ONE headline in the app's `t-page-title`
  (24px/800, the page-h1 rule) naming the state of the floor (`A quiet floor, 57 items late back`), and `+ New job` as the
  only primary (a sticky 44px bar above the bottom nav on a phone).
- **Three cards**, `auto-fit` columns of at least 300px, max width 1120px, on the record-card kit since
  2026-12-11 ("Record cards, one size smaller": a 15px card title, a 28px figure, 14px rows; the sizes below are
  the first ship's). **Out now**: a 44px display figure (`0 jobs`) and its line, then the
  late-returns row (16px/600 `text-t-out`, a muted reason, `Chase returns ›`) only while something is late,
  then one muted gear line with a mono figure. **Next**: dated rows (a 56×60 `bg-elev` date block, the name
  16px/600, `range · status` muted), a muted tail sentence, `Schedule ›`. **Waiting on**: a 64px muted label
  column (Clients · Money · Crew), `count noun · fact` (Money in `text-warn`), a `›` when the row opens a
  list; an idle row is absent.
- **Footer.** Quiet 14px muted words on a hairline: `Finish setup · 6 of 8 ›` (unfolds the setup rows in
  place), `6 crew booked`, `9 returns in the last 3 days ›`. Each is absent with nothing to say.
- **Phone.** The same blocks in the same order, one column; Out now and Waiting on rows become compact rows
  (the count leads the first line of words in the same line box, bold in its tone: `2 items late back`, the fact
  under it on the same left edge, `›`), each row a 44px link. Never a count in its own gutter column beside a
  stacked label: centred against two lines it floats away from its row (owner, 2026-12-15).
- Quiet links are `text-link` 14px with `tap-area`. No tiles, no stat grids, no badges, no per-row buttons.

**2026-09-18 decision — "no widget boards" is SUPERSEDED.** This section
used to read "no widget boards — the zones are the layout, not a
drag-and-drop grid a user can rearrange." Per explicit product-owner
sign-off, `/dashboard` (FEATUREDOCS/81) is now exactly that: a
customizable, per-user, drag-and-resize widget board (`react-grid-layout`),
with a "Customize" mode gating the drag handles/resize corners/remove
buttons and an "Add widget"/"Reset to default" affordance. The rationale for
reversing it: a fixed-zone layout can't serve every role's "what matters to
me" without either bloating into a kitchen sink or leaving someone's
most-used number a scroll away — a personal board resolves that without a
second dashboard-builder feature down the line. The fixed-zone list below is
kept as HISTORY (what v1's default board seeds from, and what "Reset to
default" restores), not as a description of a fixed constraint any more.

Also fixed while touching this section: the old "My work" zone
(`MyWorkSection` — a tasks-due block + per-project blocker badges) named
below no longer exists in the codebase; it was removed in the work-layer
program's phase 0.5 (#1242) when `/today` became the landing page and took
over that surface (FEATUREDOCS/79). Don't resurrect the name.

**2026-11-21 — Home v2 (UX Phase 11, §6c): the same bones, a calmer skin.**
This supersedes the bento-tile and order bullets further down, which are kept
as history.
- **Header.** A dynamic greeting with the first name, then the date · org. It
  is FIXED page furniture, never a widget. ONE red `+ New job`. Warehouse,
  Add gear and `Customise…` sit in the page ⋯; an action the viewer can't take
  is absent.
- **No card chrome.** Each widget is a hairline top rule, a 13 px/600 title, a
  muted mono count and a quiet `View all ›`. There are no boxes, borders,
  shadows or icon pills.
- **Rows and status.** Needs attention lines and row statuses are dot-words
  (`StatusWord`). Stat tiles are a calm row of numbers, each deep-linked to
  the list it counts (`src/lib/dashboard-links.ts`). Empty states are one
  sentence; there is no mascot.
- **Default order (D87).** Setup panel → four stat tiles (3 + 3 + 3 + 3) →
  My tasks + Needs attention (6 + 6) → On the floor now → Upcoming → Recent
  activity.
- **Customise** is desktop only (D89). While customising, the primary becomes
  `Done`, frames are dashed, the title is the drag handle, and every change
  toasts with Undo.
- **Phone.** The board is read-only in the saved order, with stat tiles two to
  a row. `+ New job` is a sticky 44 px bar above the bottom nav. The ⋯ sheet
  says Customise is on desktop.

History (pre-Phase-11):

- Dynamic greeting (Good morning/afternoon/evening) + date — this is FIXED
  page-header furniture, never a widget: a personal board can be
  rearranged and emptied, but the greeting and the "New job"/"Warehouse"/
  "Add gear"/"Customize" actions must always be there.
- Alert badges (red/amber) only when problems exist.
- **Bento grid of hard-offset-shadow tiles**, now hosted in `<DashboardCard>`
  (`src/components/dashboard/dashboard-card.tsx`) cells on
  `<DashboardGrid>` (`src/components/dashboard/dashboard-grid.tsx`) rather
  than a fixed CSS grid — same tile look (§2 hard offset shadows, `--r-lg`
  radii), now draggable/resizable in Customize mode. Each `DashboardCard`
  supplies ONE title bar (drag handle + remove button, edit-mode only) so no
  individual widget renders a second, nested card frame of its own — see
  `src/lib/dashboard-widgets.ts`'s catalog and
  `src/components/dashboard/widgets/`.
- **v1's default board** (`DEFAULT_DASHBOARD_LAYOUT`, what "Reset to
  default" restores) seeds from the pre-widget-board fixed-zone arrangement, in
  this order:
  1. **On the floor now** — the live-jobs tile (an org-wide warehouse view
     of what's out right now, not a personal work list — this is why it
     stayed on Dashboard rather than moving to Today).
  2. **Needs attention** — the org-risk chip tray (overdue returns,
     maintenance due, crew offers pending, blockers, overbookings). Chips
     only render when a problem exists (no permanent zero-chip UI).
  3. Stat tiles (active jobs / overdue returns / gear deployed / crew
     booked — 4 separate widgets), upcoming projects, recent activity feed.
  Today's three widgets (work list, day rail, needs-you rail) are in the
  CATALOG but not pre-placed on the default board — a user adds them via
  "Add widget" if they want their personal Today surface duplicated onto
  Dashboard too. Blockers still surface in exactly two places — Today's
  per-project badges, and the Needs-attention chip — never a third,
  standalone blockers panel.
- **Mobile** (`useIsMobile()`, matching the existing sidebar-stacks-on-mobile
  convention): a plain single-column stack in the saved order, drag/resize
  disabled (touch drag-resize is unreliable) — Customize can still add/
  remove widgets there.
- FadeIn delays for fixed, non-widget sections still derive from render
  order, not hand-numbered literals.

### Breadcrumb Navigation
```
Parent > Current Page
Parent > Entity Name > Edit
```
`ChevronRight` separator (3×3), `t-small text-muted`, links `hover:text-ink`.
The trail lives ONCE, in the shell's top bar (`buildTrail`); a page never draws a second copy above its header. A
nested record names its parent (`Suppliers › Factory Sound › FQ-20836`, `PageMeta parent`), and a word between two
ids (`orders`) is the parent's tab, not a crumb.

### Section Headers
Use the registry `SectionHeader` component. Two variants:
- **default** — `t-overline` label in mono, `muted` color (sentence case) + extending `1px --line` rule. The everyday section divider.
- **prominent** — Kalam label in RVLT red + extending rule. Reserve for marketing / hero / personality moments, never compliance or alert sections.

(Legacy `.section-label` CSS utility remains for non-migrated pages; new work uses `SectionHeader`.)

### Navigation
- **Sidebar items:** module-hue wayfinding (decision 2026-06-18, below). Each top-level
  item carries its module hue (`hueText`/`hueSoftBg`/`hueHoverText` maps in
  `app-sidebar.tsx`). Active: the item's hue text + hue-soft bg + `--sh-card`; hover:
  hue text + hue-soft bg. Sub-rows: hue text on `bg-elev` when active. This is an
  intentional override of the original "red-only active" nav rule — the sidebar is the
  one place module hues do double duty as the active treatment, so the nav reads as a
  coloured map of the app. **Red is still never a module hue.** The mobile bottom nav
  keeps the simpler red-active rule (§16).
- **Org avatar:** 26px, 6px radius, solid espresso background with red monogram
- **Section labels:** `t-overline`, `muted` (sentence case, §5.2)
- **NavLink:** Always use `NavLink` from `src/components/layout/nav-link.tsx`. Never plain `<Link>` for sidebar items (DOM crash risk on Next.js navigation).
- **One NAV table (6a, §6d):** `src/lib/nav.ts` feeds the 220px sidebar (three hairline groups: Home · Jobs · Finance · Schedule | Crew · Assets · Warehouse · Test & tag · Maintenance | More: Clients · Suppliers · Locations · Activity; Settings, user row and `‹ Collapse ⌘B` in the foot), the 72px rail flyouts, the phone More sheet, the breadcrumb trail and the palette `@` pages. Gates apply once in `useNavItems()`; a gated item is absent. Sub-pages show under the active module and on a hover `›` toggle. The org switcher is the sidebar head: a muted 12.5px line tight under the wordmark, its text on the wordmark's left edge (initials on the rail; ▾ and a hover fill only when there is a second org to switch to; switching toasts with Undo); the user row's second line is your role, so the org is named once; the user menu is personal (account, crew profile, admin, Theme `Dark · Light`, Keyboard shortcuts, Sign out last and red).
- **Top bar (56px):** `Breadcrumbs` (route segments from NAV, each a link, last in ink; a detail page names its record via `PageMeta`/`useBreadcrumbs`, never a raw id), the search field, the `Mira` word, the bell (mono count, no filled badge). The shell's action icons (search, Mira, bell) are `ink`, the same
  strength as the title and the page ⋯, never `muted` (they read as faded beside the title on a phone, owner 2026-12-15);
  a phone shows the bell's count only when something is unread, never a dimmed `0`. On a phone the bar is OPAQUE `paper` with no
  backdrop blur (iOS WebKit drew the blurred layer's title and icons soft); the frosted `paper/80` bar is desktop-only. Mira's panel is 384px under the bar (hairline left edge, no shadow, Esc closes), a full-height sheet on phone.

## §3 Status System

All status → color intent mappings live in `src/lib/status-colors.ts`. **Never hardcode intent classes outside this file.**

### Intent → Class Mapping (RVLT registry token names)
| Intent | Dot | Text | Pill | Background |
|--------|-----|------|------|------------|
| primary (live) | `bg-red` | `text-red` | `bg-red text-white` | `bg-red-soft` |
| success | `bg-ok` | `text-ok` | `bg-ok-soft text-ok` | `bg-ok-soft` |
| warning | `bg-warn` | `text-warn` | `bg-warn-soft text-warn` | `bg-warn-soft` |
| error | `bg-t-out` | `text-t-out` | `bg-out-soft text-t-out` | `bg-out-soft` |
| info | `bg-blue` | `text-blue` | `bg-blue-soft text-blue` | `bg-blue-soft` |
| neutral | `bg-rep` | `text-rep` | `bg-rep-soft text-rep` | `bg-rep-soft` |

### Gear stages (D2/D90) — one table
Words: `src/lib/vocabulary.ts` (`GEAR_STAGE_LABELS`). Intent: `status-colors.ts` (`gearStage` category). CHECKED_OUT reads **Out** in every status label; the verb **Deploy** stays.

| Stage | Intent | Why |
|---|---|---|
| To pick | neutral | nothing has happened yet |
| Prepped | info | packed and waiting |
| Out | primary (solid red) | the CHECKED_OUT / live state |
| Returned | warning | work remains (de-prep, checks) |
| De-prepped | success | done |
| Closed | neutral (outline) | archived |

Gear not in a case reads **Loose**. A new stage renderer reads this table; never an inline `bg-*-soft` override.

**Critical distinction:**
- `primary` pill = solid `--red` fill (`bg-red text-white`) — live/active
- `error` pill = `--t-out` text on `--out-soft` tint — problem/overdue

## §4 Keyboard Shortcuts
- Shortcut hints in button tooltips ("New Asset (N)")
- Single-key shortcuts disabled when input/textarea is focused
- Single-key shortcuts disabled when dialog/modal is open
- `?` opens shortcuts overlay
- Key caps render with `Kbd`: Geist Mono 11px, `muted` on `paper-2`, a 1px `line-2` border with a 2px bottom edge, 5px radius — one spec across RVLT (Binder and the registry use the same).

## §5 Data Visualization
Inline charts from `@/components/ui/sparkline`:
- **`Sparkline`** — tiny line chart, red stroke on espresso
- **`UtilizationBar`** — thin progress bar (red for active, amber for at-risk, green for available)

(`DateRangeBar` — the unlabeled mini timeline bar under rental dates — was removed
app-wide in 2026-07: with no legend or axis it read as decoration, not data.)

## §6 PDF Pipeline (separate from app UI)
PDF generation (`src/lib/pdfme/`) uses Helvetica (pdfme constraint — no Unicode, no web fonts). PDF branding updates are **deferred** to a follow-up PR. Do not apply RVLT design system colors or fonts to PDF templates in this redesign. See `docs/designs/ux-ui-redesign.md` T3 decision.

## §7 Theming / BrandingProvider
Each org can override accent color via Settings → Branding. `BrandingProvider` at runtime generates a full red ramp from the org's chosen primary. Default (no override) = RVLT red `oklch(0.55 0.24 25)`. The branding override applies only to `--primary` and `--red-*` ramp — not to semantic colors (success/warning/error/info stay fixed). Its label stays light in both modes (`--primary-foreground` ≈ white, as the default `#fff`): a dark label on the branded red reads as a disabled button.

## §8 State Matrix — Required States Per Surface Type

Every interactive surface must implement all applicable states. `✓` = required. `—` = not applicable.

| Surface | Empty | Loading | Error | Partial | Success | Auth-gated |
|---------|-------|---------|-------|---------|---------|-----------|
| List page | ✓ | ✓ | ✓ | — | — | ✓ |
| Detail page | — | ✓ | ✓ | — | — | ✓ |
| Form (create) | — | — | ✓ | — | ✓ | ✓ |
| Form (edit) | — | ✓ | ✓ | — | ✓ | ✓ |
| Table | ✓ | ✓ | ✓ | ✓ | — | ✓ |
| Dashboard widget | ✓ | ✓ | ✓ | — | — | — |
| Command/search | ✓ | ✓ | ✓ | — | — | — |
| Dialog | — | ✓ (submit) | ✓ | — | ✓ | — |
| Scan/warehouse | ✓ | ✓ | ✓ | — | ✓ | — |

### State Patterns
- **Empty:** Icon illustration + `t-heading` + `t-micro muted` copy + optional CTA button
- **Loading:** Skeleton shimmer matching content shape
- **Error:** Left-edge red bar notice + retry/back action. Never a full-page replacement for recoverable errors.
- **Success:** Toast notification for mutations; inline confirmation for scans/check-outs
- **Auth-gated:** Component returns `null` when `!hasPermission`. Never throws, never shows fallback UI.

## §9 Personality Rules

### Allowed
- **Kalam font:** empty state captions, annotation callouts, zero-state onboarding
- **Albert** (RVLT's character, `rvlt-designlanguage/assets/albert/`): welcome, onboarding, large empty states, success and Mira-style assistant moments, with the state always in live text. The stage-light `FlowMascot` stays Flow's in-app empty-state mark.
- **Mascot:** true zero-state (no data yet), first-time-user onboarding
- **Irreverent microcopy:** action button labels, empty state descriptions, page subtitle lines
- **Punchy operator voice:** tooltips, confirmation messages ("Gear's away"), menu items

### Banned
- Any personality in: **alert notices, overdue warnings, T&T failure states, compliance errors, conflict alerts, destructive action confirmations, export/import failures**
- Rule: if a human is about to make a decision that could affect revenue, safety, or compliance, the copy must be direct and plain

## §10 Mobbin Research Protocol
Before redesigning any major product area, use Mobbin MCP. Target domain-adjacent apps:
- Field service, dispatch, crew scheduling, project/job ops
- Inventory/equipment management, quote/billing builders
- Warehouse/logistics, compliance/checklists, admin/settings

Apply UX structure (information hierarchy, interaction patterns, navigation IA). Do NOT apply Mobbin visual styling — DESIGN.md governs all visuals.

Fallback references: Linear, Notion, Airtable, ServiceTitan, Jobber, Vercel, Supabase, Stripe Dashboard.

## §11 Display Font
`--font-display` is set to **Archivo**. This is the intentional display choice — not a fallback.

Archivo is self-hosted with weights 400–900. Always reference it via `var(--font-display)` or the `.t-display` class. Never hardcode `font-family: 'Archivo'`.

### Font loading — self-hosted, never fetched at build time
All five families load through `next/font/local` from `src/fonts/*.woff2`, declared in
`src/app/fonts.ts` (provenance + licences: `src/fonts/README.md`). `next/font/google` is
banned by lint: it downloads at `next build`, so a runner network blip failed CI and the
Docker image build. The files are the same bytes Google serves, per-subset with Google's
`unicode-range`, so rendering is unchanged — this is a delivery change, not a font change.
To add or swap a face, follow `src/fonts/README.md`.

## §15 Mobile Rules — Touch, Density, Safe Areas

### Touch Targets
- Minimum interactive target: 44×44px (iOS HIG) for all tap targets
- Use `.touch-target` utility class on interactive elements smaller than 44px
- Table row actions: full-row tap in mobile card mode (no inline icon buttons)
- Form inputs: minimum 44px height on mobile

### Density
- Mobile uses card-based layout for lists (not data tables)
- Maximum 2 columns on mobile (never 3+)
- Detail page: single column (sidebar stacks below main content)
- Section headers collapse to simple `faint` overline labels (no extending line on mobile)
- Font sizes stay at desktop values — do NOT shrink for density. The 11px floor applies on all screens.

### Safe Areas
- Always account for iOS safe-area insets using `env(safe-area-inset-*)` inline styles
- The app-shell uses `position: fixed; inset: 0; overflow: hidden` on mobile (see `globals.css`)
- Never use Tailwind arbitrary `safe-*` values — use inline `style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}`
- Bottom nav must add safe-area-inset-bottom to its own padding

### Responsive Breakpoints
| Breakpoint | Width | Behavior |
|-----------|-------|---------|
| Mobile | <= 799px (`max-width: 799px`) | Bottom nav, card lists, single column. Tailwind `md` = 800px; one constant in `src/lib/breakpoints.ts` (D68, moved below iPad portrait 2026-12-13) — an iPad mini in portrait (744px) gets this layout, with the pinned dock capped at 560px and centred from `sm` |
| Tablet | 800px–1023px (and a touch screen to 1279px) | Sidebar is the automatic 72px icon rail (icon + 10.5px label, flyouts for sub-pages), 2-column content (D67); the `rail:` variant covers both. An iPad in portrait (820/834px) is here; list columns marked `hideOnTablet` drop below `lg` |
| Desktop | >= 1024px | Full 220px sidebar (⌘B collapses to the rail, remembered), data tables, 2-column detail pages |

### Viewport Behavior
- `viewport-fit: cover`, `maximum-scale: 1` (see `layout.tsx`)
- iOS status bar: `default` (opaque, the page starts below it; `black-translucent` put iOS's top-edge blur over the top bar), themeColor = paper per scheme (`#F4EEE1` / `#141210`)
- `html { min-height: calc(100% + env(safe-area-inset-top)) }` prevents bottom gap

## §16 Mobile Navigation (Bottom Nav)

### Bottom Nav Structure
5-item fixed bottom navigation bar for mobile (<= 799px). Desktop uses the sidebar.

```
[ Home ] [ Jobs ] [ Scan ] [ Warehouse ] [ More ]
```

**6a (D1/D65) supersedes the five-module bar below:** Scan is a raised 50px red circle (a `<button>` that opens the camera from the tap); a role without warehouse loses Scan and Warehouse (absent, not greyed). Crew and Assets moved to the **More sheet** (88%, 48px rows, drill to `Open X` + sub-pages, groups Plan / Crew and gear / People / Account, user head with Organisation ›, Theme, Sign out), which is lit on Crew, Assets and Settings routes. The hamburger drawer is gone on phone. A page may register a scan handler with `useScanTarget`; with none, Scan does the outside-a-job lookup (`Open asset ›`, not found, error/offline, no permission).

**More sheet counts (UX Phase 11, §6d.6).** A row may carry a trailing count, right-aligned before its `›`: a **total** in muted mono (`Assets 605`, `Clients 26`, `200+` when the read was capped — shown even at 0, it describes the list) or an **exception** as a dot-word (`Finance 1 overdue` and `Overbookings 5 overbooked` in error; `Returns 2 overdue`, `Test & tag 4 overdue`, `Maintenance 20 open · 5 overdue` in warning) that is ABSENT at zero — nothing to chase, no word. A count never shows for a row the role can't open (the row is absent), and is read only while the sheet is open. The sidebar and rail carry no counts.

**Decision D10A (work-layer phase 0.5, #1242): Today replaces Dashboard.**
Today (`/today`) became the landing page after login and the app's personal
home — the day's agenda plus the person's work, with Triage for inbound
mentions (`docs/designs/work-layer.md` §8.1). Phones have no sidebar and all
five bottom-nav slots were already taken, so Today took Dashboard's slot
rather than add a sixth. **Dashboard moved to the account/avatar menu**
(`user-nav.tsx`). Its "My work" zone (the tasks-due block + per-project
blocker badges) was removed from the dashboard page entirely, since Today now
owned that surface and would otherwise render the same rows twice. Superseded
by D10C below.

**Decision D10B (2026-09-19): on DESKTOP, Dashboard is back in the rail.**
D10A's swap held on phones and cost too much on desktop — the org-wide read is
what people reach for from the sidebar, and the account menu is not where
anyone looks for it. So the desktop rail's first slot went back to `Dashboard`
and Today moved into the avatar menu, the exact reverse of D10A's desktop
half. Mobile was left unchanged at the time (Today kept the bottom nav's
first slot, D10A's mobile half stood). Superseded by D10C below.

**Decision D10C (2026-09-21): Today is hidden — Dashboard is the landing page
everywhere, mobile included.** Now that `/dashboard` is a customizable widget
board (FEATUREDOCS/81), the personal-agenda case D10A solved is handled by
adding Today's three widgets (work list, day rail, needs-you rail — same
components, still in the catalog) to your own board instead of a dedicated
page. `/today` and `/my-tasks` both now just redirect to `/dashboard` (kept
for old bookmarks/links/⌘K muscle memory, not deleted). This closes the
D10A/D10B desktop-vs-mobile asymmetry: Dashboard is now the bottom nav's
first slot, the sidebar logo's link, and every post-auth landing redirect, on
both platforms. Today no longer has a nav entry point anywhere — the widgets
are reachable only via "Add widget" on the dashboard board.

- Active tab: RVLT red icon + red label
- Inactive tab: `faint` icon + `faint` label
- Tab height: 56px (+ safe-area-inset-bottom)
- Icon size: 22px
- Label: `t-micro` (11px/500)
- No badges on nav items (alerts surface on the dashboard's needs-attention chips, and on the Today work-list widget's Triage bucket for anyone who's added it)

### MobileNav Component
`src/components/layout/mobile-nav.tsx` reads the same `NAV` table as `app-sidebar.tsx` (via `useNavItems()`), so an IA change is one edit in `src/lib/nav.ts`; only the bar's three route tabs (`BOTTOM_NAV_KEYS`) are chosen in `nav.ts` too.

### What Goes in the Bottom Nav vs Sidebar
- Labels (D7/D66/D90): the module names live in `src/lib/vocabulary.ts` — Jobs (was Projects), Home (was Dashboard), Schedule (was Availability). Routes do not change.
- Bottom nav (5 items): Daily-use operator workflows only
  - Home (org overview, customizable widget board; route `/dashboard`)
  - Jobs (active projects, pull sheets)
  - Warehouse (check-out/in, scanning)
  - Crew (schedule, roster)
  - Assets (gear, kits)
- Sidebar-only (desktop + overflow): Settings, Admin, Clients, Suppliers, Test & Tag, Maintenance, Reports. **Dashboard is the desktop rail's first item AND the mobile bottom nav's first slot** (D10C) — the old desktop/mobile split is gone. The old standalone "My tasks" sidebar entry is gone: `/my-tasks` now redirects to `/dashboard`, which supersedes it, same as the now-hidden `/today`.
- Settings is accessible via the avatar menu on mobile

### Deep Navigation on Mobile
- Use Sheet (bottom-sheet) for detail panels, not full-page navigation where possible
- "Back" always goes to the list (no breadcrumb trees on mobile)
- Destructive actions behind one confirmation step (no long dialogs)

## §17 Marketing Page Design

The marketing page (`/` root) is a distinct design mode from the app UI. These rules apply only to marketing/landing routes.

### Typography — marketing is Archivo dominant
- Every section heading: Archivo, large and bold (800–900 weight). This is the reverse of the app where Hanken Grotesk dominates.
- Kalam is used MORE freely: section annotations above headings (e.g. *"built from the actual job flow"*), written in RVLT red. Not restricted to empty states as in the app.
- Body copy: Hanken Grotesk as normal.

### Red emphasis word
Each hero/section heading has one key word or phrase in solid `--red` text, often with a red underline decoration element. One emphasis per heading maximum.

### Layout sections
1. **Sticky nav** — `--paper` bg, `RVLT Flow` wordmark (RVLT in red italic display, Flow in white bold), ghost Sign in + Halo CTA Book a demo
2. **Hero** — centered, floating feature-patch icons as decorative imagery, dual CTA
3. **Metrics strip** — 3–4 `Stat` widgets, one bright hero metric + siblings dim
4. **How it works** — numbered 4-step horizontal cards (BC Alphapipe step numbers in red)
5. **Features grid** — 3×2 cards, each with module-colored feature-patch icon + mini UI mockup
6. **Why section** — 2-col split: text+stat left / crew scheduler preview right
7. **Pricing** — 3-tier cards (Core dark / Flow cream featured / Network dark), cream tier pops
8. **FAQ** — accordion
9. **Final CTA** — full `bg-red` section, white headline, cream "Book a workflow demo" button
10. **Footer** — 4-col, logo+tagline, Product/Company/Resources columns

### Feature-patch floating decorations
Module-colored square icon badges (14-20px radius, soft fill bg + icon) scattered at varying scales around the hero. Same component as the module wayfinding patches — decorative use only here. Sticker edges use the fixed `--patch-border` (`#FFFDF8`). Tilt: up to ±11° in marketing hero clusters, 2–5° anywhere in the app. For gear art, use the RVLT sticker pack (`rvlt-designlanguage/assets/stickers/`) — never redraw it.

### Cream tier (pricing highlight)
Featured pricing tier: `bg-cream text-cream-ink` card, elevated above flanking dark cards. Primary CTA inside is a red `Button` (Halo CTA variant for the hero plan). Kalam annotation in the card.

### Full red CTA section
Bottom of page: `bg-red` full-width rounded section, white heading text, cream `Button` CTA, GAFF sticker badge decorative element.

### GAFF brand mark
The supplied unchanged gaff-tape-sticker.svg is a production-industry in-joke used as a brand mark in marketing contexts. Different from the FlowMascot (the robot), which is the app-context empty-state icon. Both are decorative and never used in functional alerts.

### Auth pages
Login / register / onboarding use expressive decorative chrome; app controls, typography and accessibility still follow the pinned normative rules:
- Split-panel layout: brand side (dark, BC Alphapipe headline) + form side
- NOT a floating card centered on espresso — that reads as generic SaaS

## Decisions Log
| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-06-18 | RVLT Flow rebrand from RVLT Flow | Full brand/identity change per company direction |
| 2026-06-18 | Dark espresso forced, no light mode | RVLT brand identity; operator screens in low-light venues |
| 2026-06-18 | Single RVLT red accent | Brand distinction; no palette sprawl |
| 2026-06-18 | Hard offset shadows | Tactile, distinctive, avoids generic SaaS shadow blur |
| 2026-06-18 | Archivo as display font (not BC Alphapipe) | Preferred the Archivo look; BC Alphapipe removed entirely |
| 2026-06-18 | Hanken Grotesk as font-sans | Registry canonical; replaces DM Sans from old RVLT Flow layout |
| 2026-06-18 | Geist Mono as font-mono | Registry canonical (`--font-mono: "Geist Mono"`) |
| 2026-06-18 | Red disambiguation: fill vs tint, not separate hues | Single accent is non-negotiable; treatment carries semantic meaning |
| 2026-06-18 | Personality banned from alert/compliance contexts | Operator trust; clarity over character in high-stakes UI moments |
| 2026-06-18 | Bottom nav: Dashboard/Jobs/Warehouse/Crew/Assets | Daily operator workflows; Settings → avatar menu |
| 2026-06-18 | PDF rebrand deferred | Requires 5-consumer audit; out of scope for this redesign PR |
| 2026-06-18 | Mobile §15/§16 written fresh | These sections didn't exist in old DESIGN.md |
| 2026-06-18 | --teal-* aliases kept during migration | 44 legacy files; aliases removed in per-page PRs via grep pass |
| 2026-06-18 | Keep BrandingProvider, default to RVLT red | Org theming stays; default accent switches from teal to red |
| 2026-06-18 | NavLink wrapper required in all nav PRs | Next.js/Base UI DOM crash risk if replaced with standard Link |
| 2026-06-18 | Sidebar nav uses module-hue active/hover (not red-only) | Per-module colour makes the sidebar a wayfinding map; user-directed. Red stays non-module; mobile bottom nav keeps red-active (§16) |
| 2026-09-16 | Bottom nav: Today replaces Dashboard (D10A, work-layer #1242) | Today becomes the personal landing page; phones have no sidebar and all 5 bottom-nav slots were taken, so it had to take Dashboard's slot. Dashboard moves to the avatar menu; its dashboard "My work" zone is deleted so Today's rows don't render twice |
| 2026-09-19 | Desktop rail: Dashboard returns to slot one, Today moves to the avatar menu (D10B) | D10A's swap was right for phones and wrong for the rail — the org-wide read is what people reach for from the sidebar. Mobile is unchanged (Today keeps bottom-nav slot one); Today is still the post-login landing page |
| 2026-09-21 | Today hidden everywhere; Dashboard is the landing page on mobile too (D10C) | The customizable dashboard board (FEATUREDOCS/81) already lets a user add Today's widgets to their own board, so a dedicated page is redundant. `/today`/`/my-tasks` redirect to `/dashboard`; mobile bottom-nav slot one, the sidebar logo, and every post-auth redirect now point at Dashboard on both platforms |
| 2026-10-19 | Page `h1` = `t-page-title` (24px/800 Archivo) in every RVLT app | RVLT-wide decision (rvlt-designlanguage v1.2.0); `t-title` stays for dialogs/cards/sections |
| 2026-10-19 | Light "Paper" theme retoned to pass 4.5:1 for all text pairings | Contrast decision; dark theme unchanged |
| 2026-10-19 | Sticker/patch edge = fixed `--patch-border` `#FFFDF8` | One die-cut cream with the sticker pack; `--cream` stays the text/button cream |
| 2026-10-19 | One red primary per region; buttons stay pills in Flow (Binder keeps rounded rectangles) | RVLT-wide red rule; button shape is per product |
| 2026-10-19 | Module hue table corrected to the sidebar code (Warehouse teal, Finance green) | The code was right; the table had drifted |
| 2026-10-19 | `Kbd` restyled to the shared RVLT key-cap spec at 11px | Its old classes resolved to no token; 11px floor |
| 2026-10-19 | App icon = the R mark in cream on an RVLT-red tile (PWA icons, favicon, in-app favicon default) | Replaces the pre-rebrand teal "G"; same build as Binder's icon |
| 2026-10-19 | Albert is RVLT's character; the stage light stays Flow's in-app mascot | Brand decision; Albert pack lives in rvlt-designlanguage |
| 2026-11-17 | Phase 0 vocabulary + tokens (UX unification): Jobs / Home / Schedule, Out / To pick / Loose, one stage→intent table, sidebar 220px, automatic 72px rail at <= 1023px, phone breakpoint 859px | Decisions D2, D7, D66, D67, D68, D90 of docs/designs/ux-unification-2026-10.md; labels only, routes and enums unchanged |
| 2026-12-10 | The owner's UI/UX standard: a surface answers, it never dumps (one headline, one next step, each fact once, detail folded) | Owner direction after the Finance tab info dump; the Ledger layout (#1503) is the reference |
| 2026-12-11 | Job Overview is "Verdict and one next step": a Now card, Before the gear leaves, four facts, Recent folded | Owner picked mockup direction A (`Overview-A` / `Overview-Phone`) for the standard's named example; FEATUREDOCS/69 |
| 2026-12-11 | Record pages on the card kit, one size smaller: ONE kit (`src/components/ui/record-cards/`) for every card surface; 22px headline, 28px figure, 14px body, 16–20px padding, 1px border | Owner: the Finance tab is "so much easier to read" than the flat asset page, but the cards were "a bit too big"; the scale is set once, Home / Overview / Finance / Logistics shrank with it ("Record cards, one size smaller" above) |
| 2026-12-13 | iPad portrait is a tablet (owner pick, option B of the mobile audit): phone is <= 799px, `md` = 800px, so 820/834px gets the 72px rail and two columns; the iPad mini (744px) keeps the phone layout. Lists drop a secondary column below `lg` (`hideOnTablet`); text fields are 16px on any touch screen | Supersedes D68's 859; `docs/audits/2026-12-13-mobile-audit.md` |
| 2026-12-13 | Mobile audit: touch screens to 1279px get the 72px rail; the phone dock caps at 560px from `sm`; one `DayChips` strip; the job context rail is absent on a phone; FormSheet on a phone stops below the status bar and never raises the keyboard on open; every bottom sheet swipes down to dismiss from its handle and header (`useSwipeToDismiss`) | `docs/audits/2026-12-13-mobile-audit.md` |
| 2026-12-14 | Phone gestures: a sheet swipes away from anywhere in its body (once scrolled to its top), side drawers swipe toward their edge, re-tapping the current tab scrolls to top, and the installed iOS app gets an edge swipe back | Owner: "if I swipe down in the middle of the More menu it should close"; FEATUREDOCS/19 |
