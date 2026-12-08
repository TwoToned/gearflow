import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every page `h1` is `t-page-title` (24px/800 Archivo, DESIGN.md decision 2026-10-19). The list pages' shared title
 * once hand-set `text-page-title font-semibold` (Hanken 600), so Clients, Crew, Assets, Finance and the Schedule
 * titled themselves in a different face from the floor, the Scan page and every record header.
 *
 * Allowed exceptions: the phone's compact record header (16px by design) and pages outside the app shell
 * (print, the public warehouse display, the auditor link).
 */
const EXEMPT = new Set([
  "src/components/projects/logistics/print-runsheet.tsx",
  "src/app/warehouse/display/[token]/page.tsx",
  "src/app/auditor/[token]/page.tsx",
]);

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "__tests__" || name === "generated") return [];
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return name.endsWith(".tsx") && !name.includes(".test.") ? [path] : [];
  });
}

describe("page titles", () => {
  it("every app h1 is t-page-title, never a hand-set size and weight", () => {
    const root = process.cwd();
    const offenders = tsxFiles(join(root, "src")).flatMap((file) => {
      const rel = file.replace(root + "/", "");
      if (EXEMPT.has(rel)) return [];
      return [...readFileSync(file, "utf8").matchAll(/<h1\b[^>]*className=["{`]([^"}`]*)/g)]
        .filter((m) => !/(^|\s)t-page-title(\s|$)/.test(m[1]))
        // The phone compact head is a 16px record title, not a page title.
        .filter((m) => !(rel === "src/components/ui/detail-header.tsx" && /text-base|text-\[16px\]/.test(m[1])))
        .map((m) => `${rel}: ${m[1]}`);
    });
    expect(offenders).toEqual([]);
  });
});
