// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CameraCloseContext } from "@/components/scanner/camera-close";
import { ScanLivePanel, scanCardLine } from "@/components/scan/scan-live-panel";

const asset = { kind: "asset" as const, tag: "AURA-01", asset: { assetTag: "AURA-01", modelName: "Aura 12" }, kit: null, bulk: null, location: { name: "Bay 2" } };

describe("ScanLivePanel", () => {
  it("names the loaded tag from the card and closes the camera onto it", () => {
    const close = vi.fn();
    render(<CameraCloseContext.Provider value={close}><ScanLivePanel tag="AURA-01" card={asset} verb="Check" pendingNoun={null} /></CameraCloseContext.Provider>);
    expect(screen.getByText("AURA-01 · Aura 12 · Bay 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check AURA-01 ›" }));
    expect(close).toHaveBeenCalled();
  });

  it("loading, nothing found, and an unsaved check each say so", () => {
    const { rerender } = render(<ScanLivePanel tag="AURA-01" card={undefined} verb="Check" pendingNoun={null} />);
    expect(screen.getByRole("status").textContent).toContain("Looking up");
    rerender(<ScanLivePanel tag="ZZ-9" card={{ ...asset, kind: "unknown", tag: "ZZ-9", asset: null, location: null }} verb="Test" pendingNoun={null} />);
    expect(screen.getByText(/Nothing matches/)).toBeTruthy();
    rerender(<ScanLivePanel tag="AURA-01" card={asset} verb="Check" pendingNoun="check" />);
    expect(screen.getByRole("alert").textContent).toContain("unsaved check");
    expect(screen.getByRole("button", { name: "Review" })).toBeTruthy();
  });

  it("scanCardLine words a kit, bulk and test-only tag", () => {
    expect(scanCardLine({ ...asset, kind: "kit", asset: null, kit: { assetTag: "K-1", name: "FOH rig" } })).toBe("Kit K-1 · FOH rig");
    expect(scanCardLine({ ...asset, kind: "bulk", asset: null, bulk: { assetTag: "B-1", modelName: "XLR 10m" } })).toBe("Bulk B-1 · XLR 10m");
    expect(scanCardLine({ ...asset, kind: "ttOnly", asset: null })).toBe("AURA-01 · test & tag only");
  });
});
