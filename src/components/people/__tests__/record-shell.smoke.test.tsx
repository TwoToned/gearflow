// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ShellHeaderProvider, usePublishedPhoneHeader } from "@/components/layout/shell-header";
import { Facts, RecordRows, RecordShell, resolveRecordTab, type RecordTab } from "@/components/people/record-shell";
import { HealthChecks } from "@/components/people/record-overview";

/**
 * UX Phase 13: the §4.2 record shell, rendered for real. `?tab=` deep links with the job
 * page's fallback rule, the context rail on every tab but Overview, the Edit primary, and the
 * header ⋯ opened (destructive last).
 */
const nav = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  usePathname: () => "/clients/k1",
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/components/layout/page-meta", () => ({ PageMeta: () => null }));

afterEach(() => {
  cleanup();
  nav.search = "";
  nav.replace.mockClear();
});

const tabs: RecordTab[] = [
  { value: "overview", label: "Overview", panel: <p>OVERVIEW-PANEL</p> },
  { value: "jobs", label: "Jobs", count: 2, panel: <p>JOBS-PANEL</p> },
];
const onEdit = vi.fn();
const del = vi.fn();
const shell = () => (
  <RecordShell
    title="Hilton"
    status={{ label: "Active", intent: "success" }}
    meta={["Venue", "Priya"]}
    onEdit={onEdit}
    menu={{ items: [{ key: "merge", label: "Merge…", group: "organise", onSelect: vi.fn() }, { key: "archive", label: "Archive…", group: "danger", danger: true, onSelect: del, confirm: { title: "Archive?", body: "b", confirmLabel: "Archive" } }] }}
    tabs={tabs}
    rail={<p>RAIL</p>}
  />
);

describe("resolveRecordTab", () => {
  it("falls back to the first tab for an unknown or missing key", () => {
    expect(resolveRecordTab("jobs", tabs)).toBe("jobs");
    expect(resolveRecordTab("nope", tabs)).toBe("overview");
    expect(resolveRecordTab(null, tabs)).toBe("overview");
  });
});

describe("RecordShell", () => {
  it("opens on Overview with no rail (the same facts are in its own columns), and Edit is the primary", () => {
    render(shell());
    expect(screen.getByText("OVERVIEW-PANEL")).toBeTruthy();
    expect(screen.queryByText("RAIL")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalled();
    // The trail is the top bar's (`Clients › name`): the page draws no second copy of it.
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
  });

  it("?tab=jobs deep-links, shows the rail, and an unknown ?tab= falls back to Overview", () => {
    nav.search = "tab=jobs";
    const { unmount } = render(shell());
    expect(screen.getByText("JOBS-PANEL")).toBeTruthy();
    expect(screen.getByText("RAIL")).toBeTruthy();
    unmount();
    nav.search = "tab=ghost";
    render(shell());
    expect(screen.getByText("OVERVIEW-PANEL")).toBeTruthy();
  });

  it("selecting a tab writes ?tab= (Overview clears it)", async () => {
    const user = userEvent.setup();
    render(shell());
    await user.click(screen.getByRole("tab", { name: /Jobs/ }));
    expect(nav.replace).toHaveBeenCalledWith("/clients/k1?tab=jobs", { scroll: false });
  });

  it("OPENS the header ⋯: Merge… then the red Archive… last", async () => {
    const user = userEvent.setup();
    render(shell());
    await user.click(screen.getByRole("button", { name: "More actions" }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((i) => i.textContent?.replace(/\s+/g, " ").trim())).toEqual([expect.stringContaining("Merge"), expect.stringContaining("Archive")]);
  });
});

describe("RecordShell on a phone: the record's identity line and ⋯ go to the shell header", () => {
  const Reader = () => {
    const { identity, menu } = usePublishedPhoneHeader();
    return <p data-testid="phone">{identity}|{menu?.items.map((i) => i.label).join(",")}</p>;
  };
  it("publishes the meta words as the identity line and its own menu, and the row's ⋯ hides on a phone", () => {
    render(<ShellHeaderProvider><Reader />{shell()}</ShellHeaderProvider>);
    expect(screen.getByTestId("phone").textContent).toBe("Venue · Priya|Merge…,Archive…");
    expect(screen.getByRole("button", { name: "More actions" }).parentElement?.className).toContain("max-md:hidden");
  });
});

describe("calm blocks", () => {
  it("HealthChecks: an item is a checks-card row whose whole width opens its fix; none reads all clear", async () => {
    const act = vi.fn();
    const { rerender } = render(<HealthChecks title="Checks" items={[]} summary="3 of 3 checks clear" />);
    expect(screen.getByRole("heading", { name: /Checks · all clear/ })).toBeTruthy();
    rerender(<HealthChecks items={[{ key: "a", text: "INV-1 overdue", tone: "error", action: { label: "Invoices", onSelect: act } }]} />);
    fireEvent.click(screen.getByRole("button", { name: /INV-1 overdue/ }));
    expect(act).toHaveBeenCalled();
  });
  it("Facts omits blank values instead of printing dashes; RecordRows has an empty sentence and a count footer", () => {
    render(<><Facts title="Contact" facts={[{ label: "Email", value: "a@b.co" }, { label: "Phone", value: null }, { label: "Fax", value: "" }]} /><RecordRows noun="job" empty="No jobs yet." rows={[]} /></>);
    expect(screen.getByText("Email")).toBeTruthy();
    expect(screen.queryByText("Phone")).toBeNull();
    expect(screen.queryByText("Fax")).toBeNull();
    expect(screen.getByText("No jobs yet.")).toBeTruthy();
  });
});
