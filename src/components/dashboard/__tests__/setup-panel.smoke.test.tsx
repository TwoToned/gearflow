// @vitest-environment jsdom
//
// Home's ONE setup panel (UX Phase 11, §6c.2): "Finish setup" (C6, #1104) and
// "Get started" (D1, #1105) as one progress figure and one list. Every row is
// derived from real org state, the panel is gone once both halves are dismissed
// or complete, and Dismiss has an Undo that removes exactly the rows it created.
// Home B folds it into the footer (`Finish setup · 1 of 4 ›`), so it is rendered
// through the real HomeFooter and unfolded by clicking that line.
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const DONE_ACTIVATION = {
  firstModelId: "m1",
  firstModelName: "Aura PXL",
  hasModel: true,
  hasAssetOnFirstModel: true,
  firstProjectId: "p1",
  firstProjectName: "Gala",
  hasProject: true,
  hasModelLineItemOnFirstProject: true,
};

const mocks = vi.hoisted(() => ({
  org: { data: { settings: {} } as Record<string, unknown> | undefined, isLoading: false },
  locations: [] as unknown[] | undefined,
  members: { data: [] as unknown[], isLoading: false },
  invites: { data: [] as unknown[] | undefined, isLoading: false },
  setupDismissedAt: null as number | null | undefined,
  activation: undefined as Record<string, unknown> | undefined,
  activationDismissedAt: null as number | null | undefined,
  setupDismiss: vi.fn(async (): Promise<string | null> => "setup-row"),
  setupUndismiss: vi.fn<(id: string) => Promise<void>>(async () => undefined),
  activationDismiss: vi.fn(async (): Promise<string | null> => "act-row"),
  activationUndismiss: vi.fn<(id: string) => Promise<void>>(async () => undefined),
  toast: vi.fn(),
  captured: [] as [string, unknown][],
}));

vi.mock("@/hooks/use-organization", () => ({ useOrganization: () => mocks.org }));
vi.mock("@/hooks/use-locations", () => ({ useLocations: () => mocks.locations }));
vi.mock("@/hooks/use-org-members", () => ({ useOrgMembers: () => mocks.members }));
vi.mock("@/hooks/use-pending-invitations", () => ({ usePendingInvitations: () => mocks.invites }));
vi.mock("@/hooks/use-setup-dismissal", () => ({
  useSetupDismissal: () => ({ dismissedAt: mocks.setupDismissedAt, dismiss: mocks.setupDismiss, undismiss: mocks.setupUndismiss }),
}));
vi.mock("@/hooks/use-activation-milestones", () => ({
  useActivationMilestones: () => mocks.activation,
  useActivationMilestoneAnalytics: () => undefined,
}));
vi.mock("@/hooks/use-activation-dismissal", () => ({
  useActivationDismissal: () => ({
    dismissedAt: mocks.activationDismissedAt,
    dismiss: mocks.activationDismiss,
    undismiss: mocks.activationUndismiss,
  }),
}));
vi.mock("@/lib/analytics", () => ({
  capture: (event: string, props: unknown) => mocks.captured.push([event, props]),
  AnalyticsEvent: { ActivationChecklistDismissed: "activation_checklist_dismissed" },
}));
vi.mock("sonner", () => ({ toast: Object.assign(mocks.toast, { success: mocks.toast, error: vi.fn() }) }));

import { HomeFooter } from "../home-footer";
import type { HomeData } from "../use-home-data";

// Nothing else in the footer has anything to say, so only the setup item can show.
const DATA = { stats: undefined, returns: undefined, permissions: null } as unknown as HomeData;

function renderPanel() {
  return render(<HomeFooter data={DATA} orgId="org1" compact={false} />);
}

/** Unfold the panel from its footer line (`Finish setup · 1 of 4 ›`). */
async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /· \d+ of \d+/ }));
}

/** The Undo onClick the last toast offered. */
function lastUndo(): (() => Promise<void>) | undefined {
  const opts = mocks.toast.mock.calls.at(-1)?.[1] as { action?: { onClick: () => Promise<void> } } | undefined;
  return opts?.action?.onClick;
}

beforeEach(() => {
  mocks.org = { data: { settings: {} }, isLoading: false };
  mocks.locations = [];
  mocks.members = { data: [], isLoading: false };
  mocks.invites = { data: [], isLoading: false };
  mocks.setupDismissedAt = null;
  mocks.activation = { ...DONE_ACTIVATION };
  mocks.activationDismissedAt = null;
  mocks.setupDismiss.mockReset().mockResolvedValue("setup-row");
  mocks.activationDismiss.mockReset().mockResolvedValue("act-row");
  mocks.setupUndismiss.mockClear();
  mocks.activationUndismiss.mockClear();
  mocks.toast.mockClear();
  mocks.captured = [];
});

describe("SetupPanel (smoke)", () => {
  it("shows no setup line while a read is loading (pending invites included, so Team never flashes unfinished)", () => {
    mocks.invites = { data: undefined, isLoading: true };
    renderPanel();
    expect(screen.queryByRole("button", { name: /Finish setup/ })).toBeNull();
    expect(screen.queryByText("Invite your team")).toBeNull();
  });

  it("is folded until its footer line is clicked, and folds again on a second click", async () => {
    const user = userEvent.setup();
    renderPanel();
    const line = await screen.findByRole("button", { name: "Finish setup · 0 of 4 ›" });
    expect(line.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Add your logo")).toBeNull();
    await user.click(line);
    expect(line.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Add your logo")).toBeDefined();
    await user.click(line);
    expect(screen.queryByText("Add your logo")).toBeNull();
  });

  it("one half failing to dismiss still offers Undo for the half that DID, and analytics fire only for a real dismissal", async () => {
    mocks.activation = { ...DONE_ACTIVATION, hasProject: false, hasModelLineItemOnFirstProject: false };
    mocks.activationDismiss.mockRejectedValue(new Error("offline"));
    const user = userEvent.setup();
    renderPanel();
    await openPanel(user);
    await user.click(await screen.findByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.toast.mock.calls.at(-1)?.[0]).toBe("Setup panel partly dismissed");
    // The activation half failed: no analytics for it.
    expect(mocks.captured).toEqual([]);
    await lastUndo()!();
    expect(mocks.setupUndismiss).toHaveBeenCalledWith("setup-row");
    expect(mocks.activationUndismiss).not.toHaveBeenCalled();
  });

  it("renders nothing once both halves are dismissed or complete (the footer itself is then absent)", () => {
    mocks.setupDismissedAt = Date.now();
    const { container } = renderPanel();
    expect(screen.queryByRole("button", { name: /Finish setup|Get started/ })).toBeNull();
    expect(container.querySelector("footer")).toBeNull();
  });

  it("shows the setup half with destination words and the count on its footer line", async () => {
    mocks.org = { data: { settings: { currency: "AUD" } }, isLoading: false };
    const user = userEvent.setup();
    renderPanel();
    expect(await screen.findByRole("button", { name: "Finish setup · 1 of 4 ›" })).toBeTruthy();
    await openPanel(user);
    expect(screen.getByRole("img", { name: "1 of 4 done" })).toBeTruthy();
    expect(screen.getByText("Set your currency and tax details").className).toContain("line-through");
    const logo = screen.getByText("Add your logo").closest("a");
    expect(logo?.getAttribute("href")).toBe("/settings/branding");
    expect(logo?.textContent).toContain("Branding ›");
    // Activation is all done in this fixture, so only the setup half shows.
    expect(screen.queryByText("Create your first job")).toBeNull();
  });

  it("counts pending invites toward the team row", async () => {
    mocks.members = { data: [{ id: "owner" }], isLoading: false };
    mocks.invites = { data: [{ id: "inv1" }], isLoading: false };
    const user = userEvent.setup();
    renderPanel();
    await openPanel(user);
    expect((await screen.findByText("Invite your team")).className).toContain("line-through");
  });

  it("merges the Get started half into the same panel while it is incomplete", async () => {
    mocks.activation = { ...DONE_ACTIVATION, hasModelLineItemOnFirstProject: false };
    const user = userEvent.setup();
    renderPanel();
    expect(await screen.findByRole("button", { name: "Finish setup · 3 of 8 ›" })).toBeTruthy();
    await openPanel(user);
    expect(await screen.findByText("Put that gear on the job")).toBeTruthy();
    expect(screen.getByText("Put that gear on the job").closest("a")?.getAttribute("href")).toBe("/projects/p1?tab=equipment");
    expect(screen.getByText("Aura PXL")).toBeTruthy();
  });

  it("is titled Get started once only that half has work left", async () => {
    mocks.setupDismissedAt = Date.now();
    mocks.activation = { ...DONE_ACTIVATION, hasModelLineItemOnFirstProject: false };
    renderPanel();
    expect(await screen.findByRole("button", { name: "Get started · 3 of 4 ›" })).toBeTruthy();
  });

  it("Dismiss → toast with Undo, and Undo removes exactly the rows that Dismiss created", async () => {
    mocks.activation = { ...DONE_ACTIVATION, hasProject: false, hasModelLineItemOnFirstProject: false };
    const user = userEvent.setup();
    renderPanel();
    await openPanel(user);
    await user.click(await screen.findByRole("button", { name: "Dismiss" }));

    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.toast.mock.calls.at(-1)?.[0]).toBe("Setup panel dismissed");
    expect(mocks.setupDismiss).toHaveBeenCalledTimes(1);
    expect(mocks.activationDismiss).toHaveBeenCalledTimes(1);
    expect(mocks.captured).toEqual([["activation_checklist_dismissed", { milestones_done: 2 }]]);

    await lastUndo()!();
    expect(mocks.setupUndismiss).toHaveBeenCalledWith("setup-row");
    expect(mocks.activationUndismiss).toHaveBeenCalledWith("act-row");
  });

  it("offers no Undo when the dismissal already existed (nothing was created)", async () => {
    mocks.setupDismiss.mockResolvedValue(null);
    const user = userEvent.setup();
    renderPanel();
    await openPanel(user);
    await user.click(await screen.findByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(lastUndo()).toBeUndefined();
    expect(mocks.activationDismiss).not.toHaveBeenCalled();
  });
});
