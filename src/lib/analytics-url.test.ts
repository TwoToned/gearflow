import { describe, it, expect } from "vitest";
import { redactSensitiveUrl, REDACTED } from "./analytics-url";

describe("redactSensitiveUrl", () => {
  it("keeps the app's own URL state (tabs, filters, edit sheets)", () => {
    const u = "https://flow.rvlt.app/projects/cm1abc?tab=finance&edit=1&q=lx";
    expect(redactSensitiveUrl(u)).toBe(u);
    expect(redactSensitiveUrl("/warehouse/cm1?stage=prepped")).toBe("/warehouse/cm1?stage=prepped");
  });

  it("blanks credential-carrying params and keeps the rest", () => {
    const out = redactSensitiveUrl("https://flow.rvlt.app/reset-password?token=abc123&lang=en");
    expect(out).toContain(`token=${encodeURIComponent(REDACTED)}`);
    expect(out).toContain("lang=en");
    expect(out).not.toContain("abc123");
    const oauth = redactSensitiveUrl("/api/auth/callback/google?code=xyz&state=s1&scope=email");
    expect(oauth).not.toMatch(/xyz|s1/);
    expect(oauth).toContain("scope=email");
    expect(redactSensitiveUrl("/api/crew/calendar?apiKey=k")).not.toContain("=k");
  });

  it("blanks a fragment that carries a token", () => {
    expect(redactSensitiveUrl("https://x.app/cb#access_token=t&x=1")).not.toContain("access_token=t");
  });

  it("returns non-URLs and plain paths unchanged", () => {
    expect(redactSensitiveUrl("/dashboard")).toBe("/dashboard");
    expect(redactSensitiveUrl("not a url ?? at all")).toBe("not a url ?? at all");
  });
});
