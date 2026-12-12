import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * DESIGN.md "Type Rules": the absolute font-size floor is 11px (`text-badge`), and the app is sentence case
 * everywhere (§5.2, `uppercase` is banned). The 2026-12-11 sweep found 9px and 10px text on live surfaces (the ⌘K hint
 * on every page, list thumbnails, rail activity, badges) and uppercase labels in sheets and dialogs. This scan keeps
 * both from coming back.
 *
 * Allowed: the 72px tablet rail's 10.5px item label (DESIGN.md "Tablet", D67), printed artefacts (react-pdf / pdfme,
 * the test & tag label, the pull sheet) and the pages outside the app shell (the public warehouse display, the
 * auditor link).
 */
const EXEMPT = [
  "src/lib/react-pdf/",
  "src/lib/pdfme/",
  "src/components/test-tag/label-template.tsx",
  "src/components/warehouse/pull-sheet-document.tsx",
  "src/app/warehouse/display/",
  "src/app/auditor/",
];
const RAIL_LABEL = new Set(["src/components/layout/sidebar-rail.tsx", "src/components/layout/sidebar-full.tsx"]);

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "__tests__" || name === "generated") return [];
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return name.endsWith(".tsx") && !name.includes(".test.") ? [path] : [];
  });
}

function scan(match: (rel: string, line: string) => boolean): string[] {
  const root = process.cwd();
  return tsxFiles(join(root, "src")).flatMap((file) => {
    const rel = file.replace(root + "/", "");
    if (EXEMPT.some((p) => rel.startsWith(p))) return [];
    return readFileSync(file, "utf8")
      .split("\n")
      .flatMap((line, i) => (match(rel, line) ? [`${rel}:${i + 1}`] : []));
  });
}

describe("type rules", () => {
  it("no text is set below the 11px floor", () => {
    const offenders = scan((rel, line) => {
      const sizes = [...line.matchAll(/text-\[(\d+(?:\.\d+)?)px\]/g)].map((m) => Number(m[1]));
      return sizes.some((px) => px < 11 && !(px === 10.5 && RAIL_LABEL.has(rel)));
    });
    expect(offenders).toEqual([]);
  });

  it("no label is uppercased (sentence case everywhere)", () => {
    const offenders = scan((_rel, line) => /className=.*(?<![\w-])uppercase(?![\w-])/.test(line));
    expect(offenders).toEqual([]);
  });
});
