// @vitest-environment jsdom
//
// UX fidelity L1: the job page's icon rail + drawer. The drawer is CLOSED by
// default, an icon opens it, the active icon closes it, the open panel is
// remembered per tab, the Readiness dot follows the checks (unknown is never a
// failure or an all-clear), and a row links to the tab that owns its fix.
// On a phone (below `md`) nothing renders: Overview carries those facts once.
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
vi.mock("@/hooks/use-open-job-edit", () => ({ useOpenJobEdit: () => vi.fn() }));
vi.mock("@/components/projects/project-managers-panel", () => ({ ProjectManagersPanel: () => <div>managers panel</div> }));
vi.mock("@/components/collaboration/activity-feed", () => ({ ProjectActivityFeed: () => <div>activity feed</div> }));

import type { ReadinessCheck } from "@/lib/project-readiness-checks";
let checks: ReadinessCheck[] | null = null;
vi.mock("@/hooks/use-project-readiness", () => ({ useProjectReadiness: () => ({ checks }) }));

import { JobContextRail } from "@/components/projects/job-context-rail";

const PROJECT = {
  id: "p1",
  isTemplate: false,
  rentalStartDate: "2026-11-12T00:00:00",
  rentalEndDate: "2026-11-14T00:00:00",
  location: { name: "Grand Ballroom", address: "488 George St" },
  client: { id: "c1", name: "Hilton" },
  projectManagers: [],
} as never;

const GEAR_SHORT: ReadinessCheck = {
  id: "gear", severity: "blocking", title: "2 models short", actionLabel: "Equipment", fix: { kind: "tab", tab: "equipment" },
};

function setup(over: { isTemplate?: boolean; activeTab?: string } = {}) {
  const onOpenTab = vi.fn();
  const onOpenDiscussion = vi.fn();
  const ui = (tab: string) => (
    <JobContextRail
      projectId="p1"
      orgId="org1"
      project={{ ...(PROJECT as object), isTemplate: !!over.isTemplate } as never}
      status="CONFIRMED"
      activeTab={tab}
      onOpenTab={onOpenTab}
      onOpenDiscussion={onOpenDiscussion}
    />
  );
  const view = render(ui(over.activeTab ?? "equipment"));
  return { onOpenTab, onOpenDiscussion, rerenderTab: (tab: string) => view.rerender(ui(tab)) };
}

function setDesktop(desktop: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: desktop && q.includes("min-width: 860px"),
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as never;
}

beforeEach(() => {
  cleanup();
  checks = null;
  setDesktop(true);
});

describe("JobContextRail (desktop)", () => {
  it("renders the five icon buttons and NO drawer by default", () => {
    setup();
    const rail = screen.getByRole("navigation", { name: "Job context" });
    for (const n of ["Readiness", "Schedule", "Location", "Team", "Activity"]) {
      expect(within(rail).getByRole("button", { name: n }).getAttribute("aria-pressed")).toBe("false");
    }
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.queryByText("Rental")).toBeNull();
  });

  it("an icon opens its panel; clicking the active icon closes it; another icon swaps it", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Schedule" }));
    expect(screen.getByRole("region", { name: "Schedule" })).toBeTruthy();
    expect(screen.getByText("Rental")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Schedule" }).getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(screen.getByRole("button", { name: "Location" }));
    expect(screen.getByText("Grand Ballroom")).toBeTruthy();
    expect(screen.queryByText("Rental")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Location" }));
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("Team and Activity render the existing sections", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Team" }));
    expect(screen.getByRole("link", { name: "Hilton" }).getAttribute("href")).toBe("/clients/c1");
    await userEvent.click(screen.getByRole("button", { name: "Activity" }));
    expect(screen.getByText("activity feed")).toBeTruthy();
  });

  it("remembers the open panel per tab", async () => {
    const { rerenderTab } = setup({ activeTab: "equipment" });
    await userEvent.click(screen.getByRole("button", { name: "Team" }));
    rerenderTab("labour");
    expect(screen.queryByRole("region")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Location" }));
    rerenderTab("equipment");
    expect(screen.getByRole("region", { name: "Team" })).toBeTruthy();
    rerenderTab("labour");
    expect(screen.getByRole("region", { name: "Location" })).toBeTruthy();
  });

  it("the Readiness dot shows for a failing check, and not for unknown, clear or unanswered", () => {
    checks = [GEAR_SHORT];
    setup();
    expect(document.querySelector('[data-slot="rail-dot"]')).not.toBeNull();
    cleanup();
    checks = [{ id: "conflicts", severity: "unknown", title: "Double-booked assets not checked yet" }, { id: "pricing", severity: "pass", title: "Every line is priced" }];
    setup();
    expect(document.querySelector('[data-slot="rail-dot"]')).toBeNull();
    cleanup();
    checks = null;
    setup();
    expect(document.querySelector('[data-slot="rail-dot"]')).toBeNull();
  });

  it("the Readiness panel says 'Checking' while unanswered, never an all-clear", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Readiness" }));
    expect(screen.getByText("Checking readiness…")).toBeTruthy();
    expect(screen.queryByText("Ready for prep")).toBeNull();
  });

  it("an unknown check sits with the things to sort, and the headline is not 'Ready for prep'", async () => {
    checks = [{ id: "conflicts", severity: "unknown", title: "Double-booked assets not checked yet", actionLabel: "Equipment", fix: { kind: "tab", tab: "equipment" } }];
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Readiness" }));
    expect(screen.queryByText("Ready for prep")).toBeNull();
    expect(screen.getByText(/Double-booked assets not checked yet/)).toBeTruthy();
  });

  it("a Readiness row links to the tab that owns the fix", async () => {
    checks = [GEAR_SHORT, { id: "pricing", severity: "pass", title: "Every line is priced" }];
    const { onOpenTab } = setup({ activeTab: "labour" });
    await userEvent.click(screen.getByRole("button", { name: "Readiness" }));
    expect(screen.getByText("Prep is held")).toBeTruthy();
    expect(screen.getByText(/1 check clear/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /2 models short/ }));
    expect(onOpenTab).toHaveBeenCalledWith("equipment");
  });

  it("a template offers only Location and Team", () => {
    setup({ isTemplate: true });
    const rail = screen.getByRole("navigation", { name: "Job context" });
    expect(within(rail).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Location", "Team"]);
  });
});

describe("JobContextRail (phone, below md)", () => {
  it("renders nothing: no rail and no stacked Schedule / Location / Team / Activity under the tab", () => {
    setDesktop(false);
    setup();
    expect(screen.queryByRole("navigation", { name: "Job context" })).toBeNull();
    expect(screen.queryByText("Rental")).toBeNull();
    expect(screen.queryByText("Grand Ballroom")).toBeNull();
    expect(screen.queryByText("activity feed")).toBeNull();
  });
});
