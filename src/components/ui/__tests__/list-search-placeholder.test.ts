// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

/**
 * DESIGN.md: a list's search placeholder fits its 288px box (`ListToolbar`, `md:w-72`) without clipping, about 230px of
 * text. 34 characters is the longest that fits at `text-ui-text` (`Search job, client or quote number`); the Invoices
 * hint once read `Search invoice number, job or clien`. Walks every ListPage consumer and list config, so a new list joins.
 */
const MAX = 34;
const ROOT = join(process.cwd(), "src/components");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "__tests__" ? [] : files(p);
    return /\.tsx?$/.test(f) && !/\.test\./.test(f) ? [p] : [];
  });
}

function listPlaceholders(): { file: string; text: string }[] {
  const out: { file: string; text: string }[] = [];
  for (const file of files(ROOT)) {
    const src = readFileSync(file, "utf8");
    const isList = /<ListPage\b|<PeopleList\b|searchPlaceholder: "/.test(src) || file.endsWith("finance-hub.tsx");
    if (!isList) continue;
    // ListPage props (`searchPlaceholder="…"`), list configs (`searchPlaceholder: "…"`), the hub's copy table (`search: "Search …"`).
    for (const m of src.matchAll(/searchPlaceholder(?:=|: )"([^"]+)"|\bsearch: "(Search [^"]+)"/g)) out.push({ file, text: m[1] ?? m[2] });
  }
  return out;
}

describe("list search placeholders fit the 288px box", () => {
  test("every list names two or three fields in at most 34 characters", () => {
    const found = listPlaceholders();
    expect(found.length).toBeGreaterThanOrEqual(10); // the walk really finds the lists
    const tooLong = found.filter((p) => p.text.length > MAX).map((p) => `${p.file.replace(process.cwd() + "/", "")}: ${p.text}`);
    expect(tooLong).toEqual([]);
  });
});
