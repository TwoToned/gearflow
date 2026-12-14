// @vitest-environment jsdom
//
// The smart scanner's live panel (FEATUREDOCS/12): renders the ONE lookup's answer, hands a swap back to the page's
// scan pipeline as a plain tag, fires the strip entry's own Undo, and its mode chip menu actually OPENS.
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SmartScanResult } from "@/lib/smart-scan-card";

let RESULT: SmartScanResult | undefined;
vi.mock("@/hooks/use-authed-query", () => ({ useAuthedQuery: () => RESULT }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => true }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { SmartScanPanel } from "../smart-scan-panel";

const progress = { packed: 13, total: 22, out: 0, back: 0, cases: 4, toPickLines: 3 };
const nextUp = [{ lineItemId: "l1", name: "MAC Aura XB", place: "Warehouse A / B2", done: 3, of: 4 }];

function renderPanel(over: Partial<React.ComponentProps<typeof SmartScanPanel>> = {}) {
  const props: React.ComponentProps<typeof SmartScanPanel> = {
    orgId: "org", projectId: "p1", projectNumber: "2341", projectName: "Hilton gala", stage: "pick", lastTag: "", latest: null,
    savedOffline: 0, onScan: vi.fn(), onDismiss: vi.fn(), onStageChange: vi.fn(), ...over,
  };
  render(<SmartScanPanel {...props} />);
  return props;
}

beforeEach(() => { RESULT = undefined; });

describe("SmartScanPanel", () => {
  it("Ready: progress and next up, nearest first", () => {
    RESULT = { identity: null, verdict: { kind: "unknown" }, progress, nextUp, pickList: nextUp, short: null, truncated: false };
    renderPanel();
    expect(screen.getByText("13 of 22 packed")).toBeTruthy();
    expect(screen.getByText("Next up, nearest first")).toBeTruthy();
    expect(screen.getByText("Warehouse A / B2")).toBeTruthy();
  });

  it("an item's accessories show under it in the pick list, each with its own count", () => {
    const withAcc = [{ ...nextUp[0], accessories: [{ lineItemId: "a1", name: "Power lead", done: 1, of: 4 }] }];
    RESULT = { identity: null, verdict: { kind: "unknown" }, progress, nextUp: withAcc, pickList: withAcc, short: null, truncated: false };
    renderPanel();
    const list = screen.getByRole("list", { name: "Accessories" });
    expect(list.textContent).toContain("Power lead");
    expect(list.textContent).toContain("1 of 4");
  });

  it("Blocked: a swap hands its tag to the pipeline; Undo is the strip entry's own closure", async () => {
    const user = userEvent.setup();
    RESULT = {
      identity: { tag: "AURA-08", name: "MAC Aura XB", kind: "asset", place: null },
      verdict: { kind: "blocked", block: { kind: "maintenance", detail: null }, words: "In maintenance. It stays off the job.", wanted: true, swaps: [{ assetId: "a6", tag: "AURA-06", place: "Warehouse A / B2" }] },
      progress, nextUp, pickList: nextUp, short: null, truncated: false,
    };
    const props = renderPanel({ lastTag: "AURA-08" });
    expect(screen.getByText("Can't go out")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Swap to AURA-06" }));
    expect(props.onScan).toHaveBeenCalledWith("AURA-06");
    await user.click(screen.getByRole("button", { name: "Leave it off" }));
    expect(props.onDismiss).toHaveBeenCalled();
  });

  it("Packed: shows the write's Undo; offline says how many scans are saved", async () => {
    const user = userEvent.setup();
    const undo = vi.fn();
    RESULT = {
      identity: { tag: "AURA-04", name: "MAC Aura XB", kind: "asset", place: null },
      verdict: { kind: "already", state: "packed", lineItemId: "l1", lineName: "MAC Aura XB", caseLabel: "LX-02", done: 4, of: 4 },
      progress, nextUp, pickList: nextUp, short: null, truncated: false,
    };
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    renderPanel({ lastTag: "AURA-04", latest: { id: "e", tone: "success", text: "AURA-04 packed", undo }, savedOffline: 6 });
    expect(screen.getByText(/6 scans saved on this phone/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledTimes(1);
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  });

  it("no signal: the job's last progress stays and the scan reads as saved on this phone", () => {
    RESULT = { identity: null, verdict: { kind: "unknown" }, progress, nextUp, pickList: nextUp, short: null, truncated: false };
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    const { rerender } = render(
      <SmartScanPanel orgId="org" projectId="p1" projectNumber="2341" projectName="Hilton gala" stage="pick" lastTag="" latest={null}
        savedOffline={0} onScan={vi.fn()} onDismiss={vi.fn()} onStageChange={vi.fn()} />,
    );
    RESULT = undefined; // the connection (and the read) is gone
    rerender(
      <SmartScanPanel orgId="org" projectId="p1" projectNumber="2341" projectName="Hilton gala" stage="pick" lastTag="AURA-05" latest={{ id: "e", tone: "neutral", text: "AURA-05 saved on this phone · syncs when back online" }}
        savedOffline={1} onScan={vi.fn()} onDismiss={vi.fn()} onStageChange={vi.fn()} />,
    );
    expect(screen.getByText("13 of 22 packed")).toBeTruthy();
    expect(screen.getByText("No signal")).toBeTruthy();
    expect(screen.getByText("AURA-05 saved on this phone · syncs when back online")).toBeTruthy();
    expect(screen.queryByText("Loading the job…")).toBeNull();
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  });

  it("the mode chip opens and moves the page to Load out", async () => {
    const user = userEvent.setup();
    RESULT = { identity: null, verdict: { kind: "unknown" }, progress, nextUp: [], pickList: [], short: null, truncated: false };
    const props = renderPanel();
    await user.click(screen.getByRole("button", { name: /Scanning for: Picking/ }));
    await user.click(await screen.findByText("Load out"));
    expect(props.onStageChange).toHaveBeenCalledWith("prepped");
  });

  it("Done card: Go to Prepped, and Deploy all n through the page's own verb (Phase 4)", async () => {
    const user = userEvent.setup();
    RESULT = { identity: null, verdict: { kind: "unknown" }, progress: { ...progress, packed: 22, toPickLines: 0 }, nextUp: [], pickList: [], short: null, truncated: false };
    const onDeployAll = vi.fn();
    renderPanel({ onDeployAll });
    await user.click(screen.getByRole("button", { name: "Deploy all 22" }));
    expect(onDeployAll).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Go to Prepped" })).toBeTruthy();
  });
});
