// @vitest-environment jsdom
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/components/scanner/camera-scanner-dialog", () => ({
  CameraScannerDialog: ({ onScan, panel, continuous }: { onScan: (v: string) => void; panel?: React.ReactNode; continuous?: boolean }) => (
    <div data-testid="camera" data-continuous={String(!!continuous)}>
      <button onClick={() => onScan("AURA-01")}>decode</button>
      {panel}
    </div>
  ),
}));
vi.mock("@/hooks/use-scan-lookup", () => ({ useScanLookup: () => ({ state: { status: "idle" }, run: vi.fn(), reset: vi.fn() }) }));

import { ScanTargetProvider } from "@/components/scanner/scan-target";
import { ShellScan } from "@/components/scanner/shell-scan";
import { LiveScanList } from "@/components/scanner/live-scan-list";
import { useLiveScanPanel } from "@/components/scanner/use-live-scan-panel";

function Page({ enabled = true }: { enabled?: boolean }) {
  const [seen, setSeen] = React.useState<string[]>([]);
  const panel = <LiveScanList entries={seen.map((t, i) => ({ id: String(i), tone: "success" as const, text: `${t} received` }))} />;
  const shell = useLiveScanPanel((v) => setSeen((s) => [v, ...s]), panel, { enabled });
  return <>{shell}</>;
}

describe("useLiveScanPanel", () => {
  it("routes the shell camera's decode to the page and shows the page's own results live in the camera", () => {
    render(
      <ScanTargetProvider>
        <Page />
        <ShellScan open onOpenChange={() => {}} />
      </ScanTargetProvider>,
    );
    const camera = screen.getByTestId("camera");
    expect(camera.dataset.continuous).toBe("true");
    expect(screen.getByText(/Scanned tags show here/).closest("[data-testid=camera]")).toBe(camera);
    fireEvent.click(screen.getByText("decode"));
    expect(screen.getByText("AURA-01 received").closest("[data-testid=camera]")).toBe(camera);
  });

  it("disabled: the shell falls back to its own lookup panel", () => {
    render(
      <ScanTargetProvider>
        <Page enabled={false} />
        <ShellScan open onOpenChange={() => {}} />
      </ScanTargetProvider>,
    );
    expect(screen.queryByText(/Scanned tags show here/)).toBeNull();
    expect(screen.getByText(/Aim at any tag/)).toBeTruthy();
  });
});
