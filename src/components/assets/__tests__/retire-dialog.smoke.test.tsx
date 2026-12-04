// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { RetireDialog } from "@/components/assets/detail/asset-dialogs";

const effects = {
  jobs: [{ projectId: "p1", label: "#2341 Hilton", dates: "11 Nov to 14 Nov" }],
  moreJobs: 2,
  kept: ["Its history, checks and test & tag records are kept"],
};

describe("RetireDialog (A14)", () => {
  it("names each job that holds the unit, the rest as a count, and what is kept", () => {
    render(<RetireDialog open onOpenChange={vi.fn()} tag="AURA-01" deployed={false} canDelete={false} effects={effects} onRetire={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "Retire AURA-01?" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "#2341 Hilton" }).getAttribute("href")).toBe("/projects/p1");
    expect(screen.getByText(/will show short by 1/)).toBeTruthy();
    expect(screen.getByText("and 2 more jobs")).toBeTruthy();
    expect(screen.getByText(/history, checks and test & tag records are kept/)).toBeTruthy();
    expect(screen.queryByText(/Delete permanently/)).toBeNull();
  });

  it("offers Delete only when the server says the unit is a bare row", () => {
    render(<RetireDialog open onOpenChange={vi.fn()} tag="AURA-01" deployed canDelete effects={{ jobs: [], moreJobs: 0, kept: [] }} onRetire={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText(/out on a job right now/)).toBeTruthy();
    expect(screen.getByText(/Delete permanently instead/)).toBeTruthy();
  });
});
