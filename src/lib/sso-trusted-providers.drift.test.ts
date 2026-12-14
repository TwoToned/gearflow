import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";

/**
 * `needsTrustedProviders` (sso-trusted-providers.ts) hands `[]` to every auth
 * request outside a short path list. That is only safe while that list covers
 * every Better Auth endpoint that READS `trustedProviders`. This test pins the
 * set of dist files that read it (directly, or through `handleOAuthUserInfo`,
 * the shared linking helper): a Better Auth upgrade that adds a consumer fails
 * here, and whoever bumps it checks the new endpoint's path against
 * TRUSTED_PROVIDER_PATH_PREFIXES before updating the list below.
 */
const require = createRequire(import.meta.url);

function distDir(pkg: string): string {
  // Resolve the package's main entry, then walk up to its `dist` folder.
  let dir = dirname(require.resolve(pkg));
  while (!dir.endsWith("dist")) dir = dirname(dir);
  return dir;
}

function filesReading(dir: string, needle: RegExp): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile() && entry.name.endsWith(".mjs") && needle.test(readFileSync(p, "utf8"))) out.push(relative(dir, p));
    }
  };
  walk(dir);
  return out.sort();
}

describe("Better Auth trustedProviders consumers", () => {
  it("better-auth: only the known linking routes read the list", () => {
    const files = filesReading(distDir("better-auth"), /context\.trustedProviders|handleOAuthUserInfo\(/);
    expect(files).toEqual([
      "api/routes/account.mjs", // /link-social
      "api/routes/callback.mjs", // /callback/:id
      "api/routes/sign-in.mjs", // /sign-in/social
      "oauth2/link-account.mjs", // the shared helper itself
      "plugins/one-tap/index.mjs", // /one-tap/callback
      "plugins/oauth-proxy/index.mjs", // /callback/:id/oauth-proxy, /oauth-proxy-callback
    ].sort());
  });

  it("@better-auth/sso: callbacks, ACS and /sso/register, all under /sso/", () => {
    const sso = readFileSync(join(distDir("@better-auth/sso"), "index.mjs"), "utf8");
    // Every endpoint that links or reads the list lives under /sso/ (covered by one prefix).
    const consumers = (sso.match(/handleOAuthUserInfo\(|context\.trustedProviders/g) ?? []).length;
    expect(consumers).toBe(3);
    const paths = [...sso.matchAll(/createAuthEndpoint\("([^"]+)"/g)].map((m) => m[1]);
    expect(paths.filter((p) => !p.startsWith("/sso/"))).toEqual(["/sign-in/sso"]);
  });
});
