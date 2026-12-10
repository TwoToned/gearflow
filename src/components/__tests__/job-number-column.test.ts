// @vitest-environment node
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A job number (`BCNSW-2701`) is longer than a fixed `w-14` / `w-16` mono column, so it wrapped at the hyphen
 * ("BCNSW-" over "2701") on a client record's Open jobs (UX sweep 24). A code column keeps its width as a MINIMUM and
 * never wraps: `t-mono min-w-* whitespace-nowrap`.
 */
function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === "__tests__" ? [] : tsxFiles(p);
    return p.endsWith(".tsx") && !p.endsWith(".test.tsx") ? [p] : [];
  });
}

describe("job number columns", () => {
  it("no mono span printing a job number or row code has a fixed width", () => {
    const offenders: string[] = [];
    for (const f of tsxFiles(join(process.cwd(), "src/components"))) {
      for (const line of readFileSync(f, "utf8").split("\n")) {
        if (/className="t-mono w-\d+[^"]*">\{[^}]*(projectNumber|\.code)\}/.test(line)) offenders.push(`${f}: ${line.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
