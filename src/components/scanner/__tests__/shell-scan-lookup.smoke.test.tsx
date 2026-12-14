// @vitest-environment jsdom
// The bottom bar's Scan outside a job: the smart scanner's pill and look, what the tag is, and a verb per job it is on.
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/scanner/camera-scanner-dialog", () => ({
  CameraScannerDialog: ({ panel }: { panel?: React.ReactNode }) => <div data-testid="camera">{panel}</div>,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard", useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }) }));
const found = {
  status: "found", value: "AURA-01", url: "/assets/registry/a1", label: "Asset AURA-01", cta: "Open asset ›",
  jobs: [
    { projectId: "p1", projectNumber: "261203", projectName: "Expo", state: "out", quantity: 1 },
    { projectId: "p2", projectNumber: "261204", projectName: "Gala", state: "to_pick", quantity: 2 },
  ],
};
vi.mock("@/hooks/use-scan-lookup", () => ({ useScanLookup: () => ({ state: found, run: vi.fn(), reset: vi.fn() }) }));

import { ScanTargetProvider } from "@/components/scanner/scan-target";
import { ShellScan } from "@/components/scanner/shell-scan";

describe("ShellScan lookup panel", () => {
  it("shows the pill, the tag and each job with the stage that moves it on; a link closes the camera", async () => {
    const onOpenChange = vi.fn();
    render(<ScanTargetProvider><ShellScan open onOpenChange={onOpenChange} /></ScanTargetProvider>);
    expect(screen.getByRole("button", { name: "Scanning for: Look up a tag. Change" })).toBeTruthy();
    expect(screen.getByText("Asset AURA-01")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open asset ›" }).getAttribute("href")).toBe("/assets/registry/a1");
    expect(screen.getByRole("link", { name: "Receive ›" }).getAttribute("href")).toBe("/warehouse/p1?stage=out");
    expect(screen.getByRole("link", { name: "Pick ›" }).getAttribute("href")).toBe("/warehouse/p2?stage=pick");
    expect(screen.getByText("To pick · 2")).toBeTruthy();
    screen.getByRole("link", { name: "Pick ›" }).addEventListener("click", (e) => e.preventDefault());
    await userEvent.setup().click(screen.getByRole("link", { name: "Pick ›" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
