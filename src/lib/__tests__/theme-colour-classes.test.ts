import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The colour names the June 2026 theme swap removed from `globals.css`
 * (`--color-fg-3`, `--color-error`, `--color-bg-surface`…). Tailwind v4 emits
 * NOTHING for a utility whose colour has no `--color-*` token, so a class like
 * `text-fg-3` or `text-error` silently inherits the parent's colour: grey
 * captions printed full ink, red alerts printed white, and `bg-fg-3/40` dots
 * were invisible. They were renamed to the live tokens (fg→ink, fg-2→ink-2,
 * fg-3→muted, fg-4→faint, error/danger→red-text|red, success→ok,
 * warning→warn, bg-surface→card, bg-inset→paper-2, bg-elevated→elev); this
 * keeps them from coming back.
 */
const LEGACY = [
  "fg",
  "fg-1",
  "fg-2",
  "fg-3",
  "fg-4",
  "bg-inset",
  "bg-base",
  "bg-surface",
  "bg-elevated",
  "bg-popover",
  "bg-2",
  "bg-3",
  "surface-hover",
  "surface-2",
  "success",
  "success-subtle",
  "warning",
  "warning-subtle",
  "error",
  "error-subtle",
  "danger",
  "t-ok",
];

// LEGACY holds only letters, digits and hyphens: none needs escaping in an alternation.
const PREFIX = "(?:text|bg|border(?:-[lrtbxyse])?|ring|fill|stroke|divide|outline|decoration|from|to|via|placeholder|caret)";
const DEAD = new RegExp(`(?<![\\w-])${PREFIX}-(?:${LEGACY.join("|")})(?![\\w-])`, "g");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "generated" || name === "__tests__") return [];
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("theme colour classes", () => {
  it("no source uses a colour utility whose token the theme no longer defines", () => {
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
    // The names stay dead only while the theme doesn't define them again.
    for (const name of LEGACY) expect(css).not.toMatch(new RegExp(`--color-${name}\\s*:`));

    const hits = sourceFiles(join(process.cwd(), "src")).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(DEAD)].map((m) => `${file.replace(process.cwd() + "/", "")}: ${m[0]}`),
    );
    expect(hits).toEqual([]);
  });

  it("no source hand-mixes a colour in an arbitrary class (`text-[oklch(…)]`, `bg-[#…]`): use a theme token", () => {
    const RAW = /(?<![\w-])(?:text|bg|border|ring|fill|stroke|from|to|via)-\[(?:oklch|rgb|hsl|#)[^\]]*\]/g;
    const hits = sourceFiles(join(process.cwd(), "src")).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(RAW)].map((m) => `${file.replace(process.cwd() + "/", "")}: ${m[0]}`),
    );
    expect(hits).toEqual([]);
  });

  it("every `[var(--x)]` in a class names a variable something defines (a missing one renders nothing: square corners)", () => {
    const srcDir = join(process.cwd(), "src");
    const css = cssFiles(srcDir).map((f) => readFileSync(f, "utf8")).join("\n");
    const files = sourceFiles(srcDir);
    const code = files.map((f) => readFileSync(f, "utf8")).join("\n");
    const undefinedVars = new Set<string>();
    for (const file of files) {
      for (const m of readFileSync(file, "utf8").matchAll(/\[[^\]\s"']*?var\((--[\w-]+)/g)) {
        const name = m[1];
        if (name.startsWith("--radix-")) continue; // set at runtime by Radix on the element
        const escaped = name.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
        const definedInCss = new RegExp(`${escaped}\\s*:`).test(css);
        const setInline = new RegExp(`["'\`]${escaped}["'\`]`).test(code);
        if (!definedInCss && !setInline) undefinedVars.add(`${name} (${file.replace(process.cwd() + "/", "")})`);
      }
    }
    expect([...undefinedVars]).toEqual([]);
  });
});

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return cssFiles(path);
    return name.endsWith(".css") ? [path] : [];
  });
}
