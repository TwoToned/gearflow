// @vitest-environment node
//
// Every permission a role gate asks for must be one a built-in role other than the owner
// actually holds. The owner skips every check (`hasPermission`), so a gate on an action no
// role has (`project:manage`, `orgMembers:create`, `document:create`) works for the owner
// and silently refuses everyone else: admins could not set a job's managers, approve a join
// request, or see the document slash commands. Nothing else catches it, because the person
// testing is usually the owner.
//
// Scans the literal (resource, action) pairs passed to the role gates. Agent-only scopes go
// through `requireAgentScope` and are not role permissions, so they are not scanned.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";
import { rolePermissions } from "../../convex/lib/permissionsCore";

const ROOT = join(__dirname, "..", "..");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name === "_generated" || name === "__tests__") return [];
    if (statSync(path).isDirectory()) return walk(path);
    if (!/\.tsx?$/.test(name) || /\.test\.tsx?$/.test(name) || /\.generated\.ts$/.test(name)) return [];
    return [path];
  });
}

/** The role gates and how each names its (resource, action). */
const GATES: RegExp[] = [
  /requireOrgPermission\(\s*ctx\s*,[^,]+,\s*"(\w+)"\s*,\s*"(\w+)"/g,
  /callerMay\(\s*ctx\s*,[^,]+,\s*"(\w+)"\s*,\s*"(\w+)"/g,
  /requirePermission\(\s*"(\w+)"\s*,\s*"(\w+)"/g,
  /hasPermission\([^,()]+,\s*"(\w+)"\s*,\s*"(\w+)"/g,
  /useCanDo\(\s*"(\w+)"\s*,\s*"(\w+)"/g,
  /requiredPermission:\s*\[\s*"(\w+)"\s*,\s*"(\w+)"\s*\]/g,
];

function heldByANonOwnerRole(resource: string, action: string): boolean {
  return Object.entries(rolePermissions).some(
    ([role, map]) => role !== "owner" && (map[resource as keyof typeof map] ?? []).includes(action),
  );
}

describe("permission gates", () => {
  const files = [...walk(join(ROOT, "convex")), ...walk(join(ROOT, "src"))];

  test("the scan finds the gates (guards against a pattern that silently matches nothing)", () => {
    let count = 0;
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      for (const re of GATES) count += [...src.matchAll(re)].length;
    }
    expect(count).toBeGreaterThan(500);
  });

  test("every gated permission is held by a role other than the owner", () => {
    const unheld: string[] = [];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      for (const re of GATES) {
        for (const m of src.matchAll(re)) {
          const [, resource, action] = m;
          if (heldByANonOwnerRole(resource, action)) continue;
          const line = src.slice(0, m.index).split("\n").length;
          unheld.push(`${relative(ROOT, file)}:${line} ${resource}:${action}`);
        }
      }
    }
    expect(unheld).toEqual([]);
  });
});
