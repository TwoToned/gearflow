// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import JobPaperworkSettingsPage from "@/app/(app)/settings/job-paperwork/page";

const h = vi.hoisted(() => ({
  required: new Map<string, readonly string[]>([["THEATRE", ["RISK_ASSESSMENT"]]]) as Map<string, readonly string[]> | undefined,
  canEdit: true,
  set: vi.fn(),
  undo: vi.fn(),
  announce: vi.fn(),
}));

vi.mock("@/hooks/use-job-types", async () => {
  const { resolveJobTypes } = await import("@/lib/project-type-labels");
  const types = resolveJobTypes([]);
  return { useJobTypes: () => types, useJobTypeWrites: () => ({}) };
});
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org_1" } }) }));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => h.canEdit }));
vi.mock("@/hooks/use-job-paperwork", () => ({
  useJobPaperwork: () => h.required,
  useJobPaperworkWrites: () => ({ set: h.set, undo: h.undo }),
}));
vi.mock("@/lib/list-write-toast", () => ({ announceListWrite: h.announce }));
vi.mock("@/lib/show-error", () => ({ showError: vi.fn() }));
vi.mock("@/components/ui/motion", () => ({ FadeIn: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

beforeEach(() => {
  h.required = new Map([["THEATRE", ["RISK_ASSESSMENT"]]]);
  h.canEdit = true;
  h.set.mockReset().mockResolvedValue({ projectType: "THEATRE", changed: true, auditId: "a1" });
  h.undo.mockReset().mockResolvedValue(undefined);
  h.announce.mockReset();
});
afterEach(cleanup);

describe("Settings > Job paperwork", () => {
  it("lists every job type with its required categories ticked", () => {
    render(<JobPaperworkSettingsPage />);
    expect((screen.getByLabelText("Theatre: Risk assessment") as HTMLInputElement).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByLabelText("Theatre: Contract · PO").getAttribute("aria-checked")).toBe("false");
    expect(screen.getByLabelText("Tour: Risk assessment").getAttribute("aria-checked")).toBe("false");
    // OTHER / QUOTE / INVOICE are not requirable.
    expect(screen.queryByLabelText("Theatre: Other")).toBeNull();
    expect(screen.queryByLabelText("Theatre: Quote")).toBeNull();
  });

  it("a toggle saves the whole list for that type and offers ONE exact Undo from the toast", async () => {
    render(<JobPaperworkSettingsPage />);
    fireEvent.click(screen.getByLabelText("Theatre: Contract · PO"));
    await waitFor(() => expect(h.set).toHaveBeenCalledWith({ projectType: "THEATRE", categories: ["RISK_ASSESSMENT", "CONTRACT"] }));
    expect(h.announce).toHaveBeenCalledTimes(1);
    await h.announce.mock.calls[0][0].performUndo();
    expect(h.undo).toHaveBeenCalledWith("THEATRE", "a1");
  });

  it("a save that changed nothing toasts nothing", async () => {
    h.set.mockResolvedValue({ projectType: "TOUR", changed: false, auditId: "a2" });
    render(<JobPaperworkSettingsPage />);
    fireEvent.click(screen.getByLabelText("Tour: CAD"));
    await waitFor(() => expect(h.set).toHaveBeenCalled());
    expect(h.announce).not.toHaveBeenCalled();
  });

  it("without orgSettings:update the boxes are disabled, and while loading nothing is ticked yet", () => {
    h.canEdit = false;
    const { unmount } = render(<JobPaperworkSettingsPage />);
    expect((screen.getByLabelText("Theatre: CAD") as HTMLButtonElement).disabled).toBe(true);
    unmount();
    h.required = undefined;
    render(<JobPaperworkSettingsPage />);
    expect(screen.queryByLabelText("Theatre: CAD")).toBeNull();
  });
});
