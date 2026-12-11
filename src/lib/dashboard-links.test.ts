import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DASHBOARD_LINKS, canOpenLink } from "@/lib/dashboard-links";
import { parseListState } from "@/lib/list-url-state";
import { JOBS_SPEC, jobsQueryArgs } from "@/lib/list-views/jobs";
import { INVOICES_SPEC, QUOTES_SPEC } from "@/lib/list-views/finance";
import { ORG_ROLES, rolePermissions } from "@/lib/permissions";
import { visibleNav } from "@/lib/nav";

const APP = join(process.cwd(), "src/app/(app)");

function split(href: string): { path: string; params: URLSearchParams } {
  const [path, query = ""] = href.split("?");
  return { path, params: new URLSearchParams(query) };
}

describe("DASHBOARD_LINKS", () => {
  it("every href opens a real (app) route", () => {
    for (const [key, link] of Object.entries(DASHBOARD_LINKS)) {
      const { path } = split(link.href);
      expect(existsSync(join(APP, path, "page.tsx")), `${key} → ${path}`).toBe(true);
    }
  });

  it("every Jobs href survives the Jobs URL parser intact (nothing dropped as junk)", () => {
    const jobs = Object.values(DASHBOARD_LINKS).filter((l) => split(l.href).path === "/projects");
    expect(jobs.length).toBeGreaterThan(0);
    for (const link of jobs) {
      const { params } = split(link.href);
      const state = parseListState(params, JOBS_SPEC);
      const seg = params.get("seg");
      if (seg) expect(state.seg, link.href).toBe(seg);
      for (const key of [...params.keys()].filter((k) => k !== "seg")) {
        expect(state.filters[key], `${link.href} keeps ${key}`).toEqual(params.get(key)!.split(","));
      }
    }
  });

  it("Out now's count opens the Jobs Out segment", () => {
    expect(parseListState(split(DASHBOARD_LINKS.jobsOut.href).params, JOBS_SPEC).seg).toBe("out");
  });

  it("Chase returns opens the overdue filter on segment All (D85, Q1)", () => {
    const { params } = split(DASHBOARD_LINKS.overdueReturns.href);
    const state = parseListState(params, JOBS_SPEC);
    expect(state.seg).toBe("all");
    expect(jobsQueryArgs(state, 0).overdue).toBe(true);
  });

  it("Waiting on's Clients and Money rows open exactly the Finance hub segment they count", () => {
    const quotes = split(DASHBOARD_LINKS.quotesSent.href).params;
    expect(quotes.get("tab")).toBe("quotes");
    expect(parseListState(quotes, QUOTES_SPEC).seg).toBe("sent");
    const invoices = split(DASHBOARD_LINKS.invoicesOverdue.href).params;
    expect(invoices.get("tab")).toBe("invoices");
    expect(parseListState(invoices, INVOICES_SPEC).seg).toBe("overdue");
  });
});

describe("canOpenLink", () => {
  it("any action on the link's resource opens it (the shell's rule); loading permissions read as no", () => {
    expect(canOpenLink(DASHBOARD_LINKS.activity, { reports: ["view"] })).toBe(true);
    expect(canOpenLink(DASHBOARD_LINKS.activity, { reports: [] })).toBe(false);
    expect(canOpenLink(DASHBOARD_LINKS.activity, { project: ["read"] })).toBe(false);
    expect(canOpenLink(DASHBOARD_LINKS.activity, null)).toBe(false);
    expect(canOpenLink({ href: "/x", tip: "x" }, null)).toBe(true);
  });

  it("with the REAL role tables, every built-in role can open Activity, and agrees with what the shell shows", () => {
    for (const role of ORG_ROLES) {
      const perms = role === "owner" ? null : rolePermissions[role];
      if (!perms) continue; // owner holds everything via hasPermission's safety net
      expect(canOpenLink(DASHBOARD_LINKS.activity, perms), role).toBe(true);
      for (const link of Object.values(DASHBOARD_LINKS)) {
        const shown = !!link.resource && visibleNav(perms).some((i) => i.resource === link.resource);
        if (shown) expect(canOpenLink(link, perms), `${role} ${link.href}`).toBe(true);
      }
    }
  });
});
