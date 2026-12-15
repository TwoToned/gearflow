import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/**
 * Static guards for DESIGN.md §15 (Mobile Rules).
 *
 * These exist because each rule below was violated in shipped code and only
 * surfaced when the app was driven at 375px — typecheck, lint and `next build`
 * all pass on every one of them. A full Playwright pass would catch them too,
 * but needs a database and a Convex deployment; these run in the existing CI.
 *
 * When a rule legitimately doesn't apply, add the file to that rule's allowlist
 * with a reason rather than loosening the pattern.
 */

const SRC = path.resolve(__dirname, "../..");

/**
 * Every .tsx under src/, excluding tests and generated code.
 *
 * Hand-rolled rather than `fs.globSync`, which only exists on Node 22+ — CI runs
 * Node 20, where it is `undefined` and every rule below throws.
 */
function sourceFiles(dir: string = SRC): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name === "generated") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

function read(file: string) {
  return { rel: path.relative(SRC, file), text: readFileSync(file, "utf8") };
}

/** Every string literal in a chunk of source. Skips `${...}` interpolations. */
function stringLiterals(src: string): string[] {
  const out: string[] = [];
  const re = /(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) out.push(m[2].replace(/\$\{[^}]*\}/g, " "));
  return out;
}

/**
 * Every class string in a file, including ones built through `cn(...)`,
 * ternaries and template literals — the codebase's dominant idioms.
 *
 * Known limitation: both arms of a ternary are extracted, so a genuinely
 * runtime-guarded `cond ? "grid-cols-2" : "grid-cols-3"` would be reported.
 * No such pattern exists today; if one appears, allowlist the file.
 */
function classStrings(text: string): string[] {
  const out: string[] = [];
  const re = /class[Nn]ame\s*=\s*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const rest = text.slice(m.index + m[0].length);
    if (rest[0] === "{") {
      // Balanced-brace scan so `cn(a, b && "x")` and nested calls are captured whole.
      let depth = 0;
      let end = 0;
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === "{") depth++;
        else if (rest[i] === "}" && --depth === 0) {
          end = i;
          break;
        }
      }
      out.push(...stringLiterals(rest.slice(1, end)));
    } else {
      out.push(...stringLiterals(rest.slice(0, rest.indexOf(">") + 1)).slice(0, 1));
    }
  }
  return out;
}

/**
 * The full opening tag of every `<TagName ...>` in a file.
 *
 * A regex like `/<Button[^>]*>/` cannot do this: JSX props routinely contain
 * `>` inside `onClick={() => ...}`, which truncates the match before the
 * className is ever seen. Walk the tag instead, tracking brace and string
 * depth, and stop at the first `>` that is genuinely at depth zero.
 */
function openingTags(text: string, tagName: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tagName}\\b`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let depth = 0;
    let quote: string | null = null;
    for (let i = m.index; i < text.length; i++) {
      const c = text[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) {
        out.push(text.slice(m.index, i + 1));
        break;
      }
    }
  }
  return out;
}

/**
 * The scanners must have teeth. An earlier version of this file used
 * `/<Button[^>]*>/` and `className="..."`, which silently matched nothing for
 * the codebase's two dominant idioms — an inline `onClick={() => ...}` (whose
 * `>` truncated the tag) and `className={cn(...)}`. The guard passed because it
 * was blind, not because the code was clean. These cases lock that shut.
 */
describe("compliance scanners see through the codebase's real idioms", () => {
  it("reads a Button tag past an inline arrow-function prop", () => {
    const src = `<Button size="icon" onClick={() => go(a > b)} className="size-7" />`;
    const [tag] = openingTags(src, "Button");
    expect(tag).toContain('className="size-7"');
    expect(classStrings(tag).join(" ")).toContain("size-7");
  });

  it("reads classes out of cn(), ternaries and template literals", () => {
    const src = `<Button size="icon" className={cn("size-8", open && "bg-elev", \`ring-\${n}\`)} />`;
    const [tag] = openingTags(src, "Button");
    const classes = classStrings(tag).join(" ").split(/\s+/);
    expect(classes).toContain("size-8");
    expect(classes).toContain("bg-elev");
  });

  it("actually finds the icon Buttons it claims to police", () => {
    // If this drops to 0, the scanner has gone blind again and every other
    // assertion in this file is vacuously true.
    const found = sourceFiles()
      .map((f) => openingTags(read(f).text, "Button").filter((t) => /size\s*=\s*"icon"/.test(t)))
      .reduce((n, tags) => n + tags.length, 0);
    expect(found).toBeGreaterThan(40);
  });

  it("counts a bare sub-44px icon Button as a violation", () => {
    const classes = classStrings(`<Button size="icon" className={cn("size-8")} />`);
    expect(classes.join(" ").split(/\s+/)).toContain("size-8");
  });
});

describe("DESIGN.md §15 — max 2 columns on mobile", () => {
  // Grids that are genuinely N-across by nature, verified legible at 375px.
  const ALLOWED = new Map<string, string>([
    ["app/(app)/availability/page.tsx", "month calendar — 7 days is the correct rendering"],
    ["components/ui/range-calendar.tsx", "month calendar"],
    ["components/admin/icon-picker.tsx", "icon swatch grid, not content columns"],
    ["components/ui/photo-grid-input.tsx", "thumbnail grid, not content columns"],
    ["app/warehouse/display/[token]/page.tsx", "fixed-size warehouse kiosk display, never a phone"],
  ]);

  it("has no unprefixed grid-cols-3 or wider outside the allowlist", () => {
    const violations: string[] = [];

    for (const file of sourceFiles()) {
      const { rel, text } = read(file);
      if (ALLOWED.has(rel)) continue;

      for (const cls of classStrings(text)) {
        for (const token of cls.split(/\s+/)) {
          // A breakpoint-prefixed token (sm:grid-cols-3) only applies above that
          // breakpoint, so it can never affect a phone.
          if (token.includes(":")) continue;
          const m = /^grid-cols-(\d+)$/.exec(token);
          if (m && Number(m[1]) >= 3) violations.push(`${rel} → "${token}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

describe("DESIGN.md §15 — hover-reveal controls stay reachable on touch", () => {
  // Tailwind gates `hover:` behind `@media (hover: hover)`. A control that is
  // `opacity-0` until `group-hover:` is therefore invisible AND untappable on a
  // phone unless it also un-hides under `pointer-coarse:`.
  const ALLOWED = new Map<string, string>([
    [
      "components/projects/line-item-inline-cells.tsx",
      "`+ Discount` is not rendered at all on a coarse pointer (`pointer-coarse:hidden` on its slot); touch sets a discount in the row's Edit",
    ],
    [
      "app/(app)/settings/test-and-tag/profiles/page.tsx",
      "decorative 2px accent bar, not an interactive control",
    ],
    [
      "app/(app)/availability/page.tsx",
      "decorative 3px left accent bar on the agenda row, not an interactive control",
    ],
  ]);

  it("pairs every group-hover:opacity-100 with pointer-coarse:opacity-100", () => {
    const violations: string[] = [];

    for (const file of sourceFiles()) {
      const { rel, text } = read(file);
      if (ALLOWED.has(rel)) continue;

      for (const cls of classStrings(text)) {
        const tokens = cls.split(/\s+/);
        // The three ways a control gets revealed on hover, and the token that
        // hides it by default. `opacity-0` is the common one; `hidden` and
        // `invisible` strand a control on touch just as completely.
        const reveals: [RegExp, string, string][] = [
          [/group-hover(\/[\w-]+)?:opacity-100/, "opacity-0", "pointer-coarse:opacity-100"],
          [/group-hover(\/[\w-]+)?:(flex|block|inline|inline-flex|grid)/, "hidden", "pointer-coarse:"],
          [/group-hover(\/[\w-]+)?:visible/, "invisible", "pointer-coarse:visible"],
        ];

        for (const [revealRe, hider, restore] of reveals) {
          if (!revealRe.test(cls)) continue;
          // Only an UNPREFIXED hider hides the control on a phone. `md:opacity-0`
          // is already mobile-safe — the control is simply visible below `md`.
          if (!tokens.includes(hider)) continue;
          if (cls.includes(restore)) continue;
          violations.push(`${rel} → "${cls.slice(0, 90)}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

describe("DESIGN.md §15 — 44px minimum tap target", () => {
  const ALLOWED = new Map<string, string>([
    [
      "components/projects/equipment-rows.tsx",
      // The row's action cluster lives in a w-32 (128px) table cell; three 44px
      // buttons would be 132px and spill onto the Total column. §15's real answer
      // here is "no inline icon buttons in mobile card mode" — this table needs a
      // card layout, which is a redesign, not a sizing fix.
      "w-32 action cell; needs the §15 card treatment, not bigger buttons",
    ],
  ]);

  it("has no icon Button shrunk below 44px without restoring it at a breakpoint", () => {
    const violations: string[] = [];

    for (const file of sourceFiles()) {
      const { rel, text } = read(file);
      if (ALLOWED.has(rel)) continue;

      for (const tag of openingTags(text, "Button")) {
        if (!/size\s*=\s*"icon"/.test(tag)) continue;

        const classes = classStrings(tag).join(" ").split(/\s+/).filter(Boolean);
        if (classes.length === 0) continue; // no override — inherits size-11 (44px)

        // DESIGN.md §15 sanctions `.touch-target`, which restores a 44px hit box
        // on coarse pointers without changing the button's visual density.
        if (classes.includes("touch-target")) continue;

        for (const token of classes) {
          if (token.includes(":")) continue; // breakpoint-scoped, desktop-only
          const sz = /^(?:size|h)-(\d+)$/.exec(token);
          // Tailwind spacing: 11 = 2.75rem = 44px. Anything smaller is a violation.
          if (sz && Number(sz[1]) < 11) {
            violations.push(`${rel} → size="icon" with "${token}"`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

describe("UX unification §5/§13 — row primitives on a phone", () => {
  const ui = (name: string) => readFileSync(path.join(SRC, "components/ui", name), "utf8");

  it("the row ⋯ is always rendered, 40px on a phone (D39), with a 44px hit box on touch", () => {
    const menu = ui("action-menu.tsx");
    expect(menu).toContain('"size-10"');
    expect(menu).toContain("touch-target");
    // never hover-gated: it must not be hidden until hover
    expect(menu).not.toMatch(/\bhidden\b[^"]*group-hover/);
  });

  it("stage chips are tap-sized and scroll sideways rather than wrap", () => {
    const stage = ui("stage-filter.tsx");
    expect(stage).toContain("min-h-11");
    expect(stage).toContain("overflow-x-auto");
  });

  it("phone sheet items are 48px and the sheet respects the safe area", () => {
    const sheet = ui("bottom-sheet.tsx");
    expect(sheet).toContain("min-h-12");
    expect(sheet).toContain("env(safe-area-inset-bottom)");
  });

  it("the phone row's checkbox is 22px (the one Checkbox owns it, prototype `.lrow .cb`)", () => {
    expect(ui("checkbox.tsx")).toContain("max-md:size-[22px]");
  });
});

describe("UX Phase 15 — the Crew workspace on a phone (§9h.6)", () => {
  const crew = (rel: string) => readFileSync(path.join(SRC, "components/crew/workspace", rel), "utf8");

  it("the head words (Planner · Timesheets) are 44px tap targets", () => {
    const head = readFileSync(path.join(SRC, "components/ui/list-page-parts.tsx"), "utf8");
    const words = head.slice(head.indexOf("function HeadWordLinks"), head.indexOf("export function ListHead"));
    expect(words).toContain("min-h-11");
  });

  it("Log time's people rows and the roles sheet's rows are at least 44px", () => {
    expect(crew("timesheets/log-time-sheet.tsx")).toMatch(/<label[^>]*min-h-11/);
    expect(crew("roles/crew-roles-sheet.tsx")).toContain("min-h-12");
  });

  it("sheets open from the bottom on a phone, and every field is the 16px Input/Textarea", () => {
    for (const rel of ["timesheets/time-entry-sheet.tsx", "timesheets/log-time-sheet.tsx", "roles/crew-roles-sheet.tsx"]) {
      expect(crew(rel)).toContain('side={isMobile ? "bottom" : "right"}');
    }
    const fields = crew("timesheets/time-entry-fields.tsx");
    expect(fields).not.toMatch(/<input\b/);
    expect(fields).not.toMatch(/text-(xs|sm)\b/);
  });

  it("planner on a phone: day mode (no 7-column grid), 64px cards with a 22px tick, 44px day chips, bottom sheets, 16px fields", () => {
    expect(crew("planner/crew-planner.tsx")).toMatch(/if \(phone\) return "phone"/);
    const phone = crew("planner/phone-day-list.tsx");
    expect(phone).toContain("min-h-16");
    expect(phone).toContain("size-[22px]");
    expect(phone).toContain("<DayChips"); // the one phone day strip (Schedule shares it)
    expect(read(path.join(SRC, "components/ui/day-chips.tsx")).text).toMatch(/role="tab"[\s\S]*min-h-11/);
    for (const rel of ["planner/offer-call-sheet.tsx", "planner/call-sheet.tsx"]) expect(crew(rel)).toContain('side={isMobile ? "bottom" : "right"}');
    const offer = crew("planner/offer-call-sheet.tsx");
    expect(offer).not.toMatch(/<input\b/);
    expect(offer).toContain("grid-cols-1 gap-3 md:grid-cols-2"); // max 2 columns, 1 on a phone
  });

  it("planner ticks: ≥ 24px on the desktop grid, 44px on the phone cards; no interactive nested in a role=button", () => {
    const grid = crew("planner/planner-grid.tsx");
    expect(grid).toContain("min-h-6 min-w-6"); // 24px target (the Checkbox base is 44px; never smaller than 24)
    expect(grid).not.toContain('role="button"');
    // The phone card keeps the Checkbox's own 44px target and only enlarges the box.
    expect(crew("planner/phone-day-list.tsx")).toMatch(/className="\[&>span\]:size-\[22px\]"/);
  });

  it("planner on a phone: the sticky primary sits in the shared dock, replaced by the bulk bar while ticked", () => {
    expect(crew("planner/crew-planner.tsx")).toMatch(/isMobile && p\.primary && liveCount === 0 && <StickyPrimary/);
    expect(crew("planner/crew-planner.tsx")).toContain("<PinnedAboveBottomNav>");
  });

  it("Export all… stays in the page ⋯ on a phone (it is the only date-range export)", () => {
    expect(crew("timesheets/timesheets-list.tsx")).toContain("pageMenu={{ items: [...ws.menuItems, exportAll] }}");
    // Its date fields are the 16px Input, so a phone never zooms.
    expect(crew("timesheets/export-dialog.tsx")).not.toMatch(/<input\b/);
  });
});

describe("UX Phase 7 — the job Overview's text links are 44px tap targets on a phone", () => {
  const src = (rel: string) => readFileSync(path.join(SRC, rel), "utf8");

  it("`.tap-area` grows the hit box to at least 44×44px below md, without moving the line", () => {
    const css = src("app/globals.css");
    expect(css).toMatch(/\.tap-area::after\s*\{[^}]*width:\s*max\(100%,\s*44px\)[^}]*height:\s*max\(100%,\s*44px\)/);
  });

  it("every Overview text link and button carries it (PM +, Logistics ›, and n more ›, see what changed ›, directions)", () => {
    // The Overview's quiet links are the record-card kit's `CardTextButton` / `CardTextLink`.
    expect(src("components/ui/record-cards/card.tsx")).toMatch(/const LINK = "tap-area /);
    expect(src("components/projects/overview/context-cards.tsx")).toMatch(/CardTextButton/);
  });

  it("the cancelled notice's Delete job… carries it", () => {
    expect(src("components/projects/job-header.tsx")).toMatch(/"tap-area text-t-out"/);
  });
});

describe("Home B — Home's rows and quiet words are 44px tap targets on a phone", () => {
  const src = (rel: string) => readFileSync(path.join(SRC, rel), "utf8");
  const HOME = "components/dashboard";

  it("the quiet words (Chase returns ›, Schedule ›, the footer, the setup panel's Dismiss) use the shared tap-area", () => {
    // Chase returns ›, Schedule › and the footer's returns link are the kit's `CardTextLink` (tap-area).
    expect(src("components/ui/record-cards/card.tsx")).toMatch(/const LINK = "tap-area /);
    for (const f of ["home-out-now.tsx", "home-next.tsx", "home-footer.tsx"]) expect(src(`${HOME}/${f}`)).toMatch(/<CardTextLink /);
    expect(src(`${HOME}/home-footer.tsx`)).toMatch(/cn\("tap-area /);
    expect(src(`${HOME}/setup-panel.tsx`)).toMatch(/cn\("tap-area ml-auto /);
  });

  it("every Home row link is at least 44px tall (compact rows, Next rows, Waiting on rows, setup rows)", () => {
    expect(src(`${HOME}/home-parts.tsx`)).toMatch(/grid min-h-11 grid-cols-\[minmax\(0,1fr\)_12px\]/);
    expect(src(`${HOME}/home-next.tsx`)).toMatch(/\("group flex min-h-11 /);
    expect(src(`${HOME}/home-waiting-on.tsx`)).toMatch(/"grid min-h-11 /);
    expect(src(`${HOME}/setup-panel.tsx`)).toMatch(/className=\{cn\("flex min-h-11 /);
  });

  it("the ⌘K palette's drill crumb and children toggle are 44px on a phone", () => {
    const chrome = src("components/layout/palette/palette-chrome.tsx");
    expect(chrome).toMatch(/onClick=\{onClick\} className="tap-area /);
    expect(chrome).toMatch(/onClick=\{p\.onToggleChildren\}[^>]*max-md:size-11/);
  });
});
