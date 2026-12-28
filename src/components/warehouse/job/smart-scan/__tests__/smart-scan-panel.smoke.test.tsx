// @vitest-environment jsdom
//
// The smart scanner's live panel (FEATUREDOCS/12): renders the ONE lookup's answer, hands a swap back to the page's
// scan pipeline as a plain tag, fires the strip entry's own Undo, and its mode chip menu actually OPENS.
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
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

  describe("Add as internal item", () => {
    const identity = { tag: "P2-3", name: "P2 Headphone Amp", kind: "asset" as const, place: null };
    const rest = { progress, nextUp, pickList: nextUp, short: null, truncated: false };
    // The pipeline's entry says the item's NAME, never its tag: the card must match it by the tag it carries.
    const offer = (onSelect = vi.fn()) => ({ id: "e", tone: "error" as const, text: "P2 Headphone Amp is not on this job", tag: "P2-3", offer: "new" as const, action: { label: "Add as internal item", onSelect } });

    it.each([
      ["the job already has every one it asks for", "full" as const, "Not needed", "This job already has every one it asks for."],
      ["the job doesn't ask for the model", "model" as const, "Not on this job", "This job doesn't ask for it."],
    ])("%s: the card offers it beside Leave it off", async (_name, reason, kicker, detail) => {
      const user = userEvent.setup();
      const add = vi.fn();
      RESULT = { identity, verdict: { kind: "not_on_job", reason, asks: null, suggestion: null }, ...rest };
      const props = renderPanel({ lastTag: "P2-3", latest: offer(add) });
      expect(screen.getByText(kicker)).toBeTruthy();
      expect(screen.getByText(detail)).toBeTruthy();
      // An untaken offer adds no second reason to the card.
      expect(screen.queryByText("P2 Headphone Amp is not on this job")).toBeNull();
      await user.click(screen.getByRole("button", { name: "Add as internal item" }));
      expect(add).toHaveBeenCalledTimes(1);
      await user.click(screen.getByRole("button", { name: "Leave it off" }));
      expect(props.onDismiss).toHaveBeenCalled();
    });

    it("a refused add shows its reason and can be tried again", () => {
      RESULT = { identity, verdict: { kind: "not_on_job", reason: "full", asks: null, suggestion: null }, ...rest };
      renderPanel({ lastTag: "P2-3", latest: { ...offer(), offer: "again", text: "Your role can't do that" } });
      expect(screen.getByText("Your role can't do that")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Add as internal item" })).toBeTruthy();
    });

    it("a unit that can't go out is never offered, nor is another tag's offer", () => {
      RESULT = { identity, verdict: { kind: "blocked", block: { kind: "out_elsewhere", detail: "#2 Tour" }, words: "Booked on #2 Tour.", wanted: false, swaps: [] }, ...rest };
      renderPanel({ lastTag: "P2-3", latest: offer() });
      expect(screen.queryByRole("button", { name: "Add as internal item" })).toBeNull();
      cleanup();
      RESULT = { identity: { ...identity, tag: "P2-4" }, verdict: { kind: "not_on_job", reason: "full", asks: null, suggestion: null }, ...rest };
      renderPanel({ lastTag: "P2-4", latest: offer() });
      expect(screen.queryByRole("button", { name: "Add as internal item" })).toBeNull();
    });

    it("once added the card shows Packed with Undo; undone, it is a plain not-needed card again", () => {
      const added = { id: "e2", tone: "success" as const, text: "Added as Internal: P2 Headphone Amp", tag: "P2-3", undo: vi.fn() };
      RESULT = { identity, verdict: { kind: "already", state: "packed", lineItemId: "l9", lineName: "P2 Headphone Amp", caseLabel: null, done: 1, of: 1 }, ...rest };
      renderPanel({ lastTag: "P2-3", latest: added });
      expect(screen.getByText("Added as Internal: P2 Headphone Amp")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
      cleanup();
      RESULT = { identity, verdict: { kind: "not_on_job", reason: "full", asks: null, suggestion: null }, ...rest };
      renderPanel({ lastTag: "P2-3", latest: added });
      expect(screen.queryByText("Added as Internal: P2 Headphone Amp")).toBeNull();
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });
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
