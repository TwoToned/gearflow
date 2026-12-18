// @vitest-environment jsdom
//
// The phone half of "Use phone as scanner" (FEATUREDOCS/85): it reads the one-time secret from the fragment, strips
// it from the address bar before anything else, claims once, waits for the laptop's Allow, then scans.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

type PhoneView = { status: string; endWords: string | null; ownerName: string; recent: unknown[] } | null;
let view: PhoneView | undefined;
const calls: { name: string; args: Record<string, unknown> }[] = [];

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: (_fn: unknown, args: unknown) => (args === "skip" ? undefined : view),
  useMutation: (fn: { name: string }) => async (args: Record<string, unknown>) => {
    calls.push({ name: fn.name, args });
    return { ok: true, seq: 1 };
  },
}));
vi.mock("../../../../convex/_generated/api", () => ({
  api: { scanSessions: { claimNative: { name: "claim" }, pushScanNative: { name: "push" }, endNative: { name: "end" }, phoneView: { name: "view" } } },
}));
vi.mock("@/hooks/use-scan-feedback", () => ({ useScanFeedback: () => ({ play: vi.fn() }) }));
vi.mock("@/components/scanner/camera-scanner-dialog", () => ({
  CameraScannerDialog: ({ title, onScan }: { title: string; onScan: (v: string) => void }) => (
    <div role="dialog">
      {title}
      <button onClick={() => onScan("ASSET-9")}>fake read</button>
    </div>
  ),
}));

import { PairPhoneScreen } from "@/components/scanner/pair-phone-screen";

const SECRET = "abcdefghijklmnopqrstuv";

beforeEach(() => {
  calls.length = 0;
  sessionStorage.clear();
  window.history.replaceState(null, "", `/pair/sess1#${SECRET}`);
});

describe("PairPhoneScreen", () => {
  it("strips the secret, claims once, and waits for the laptop", async () => {
    view = { status: "requested", endWords: null, ownerName: "Jayden", recent: [] };
    render(<PairPhoneScreen sessionId="sess1" />);
    await waitFor(() => expect(calls.filter((c) => c.name === "claim")).toHaveLength(1));
    expect(window.location.hash).toBe("");
    expect(calls[0]!.args).toMatchObject({ sessionId: "sess1", secret: SECRET });
    expect(await screen.findByText("Waiting for Jayden to allow this phone on the laptop.")).toBeTruthy();
  });

  it("once allowed, scanning sends each read once", async () => {
    view = { status: "active", endWords: null, ownerName: "Jayden", recent: [] };
    render(<PairPhoneScreen sessionId="sess1" />);
    await userEvent.click(await screen.findByRole("button", { name: /Start scanning/ }));
    const read = await screen.findByRole("button", { name: "fake read" });
    await userEvent.click(read);
    await userEvent.click(read); // the same tag held in frame
    const pushes = calls.filter((c) => c.name === "push");
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.args).toMatchObject({ sessionId: "sess1", raw: "ASSET-9" });
    expect(screen.getAllByText("Sending…").length).toBeGreaterThan(0);
  });

  it("without a code, says how to get one", async () => {
    window.history.replaceState(null, "", "/pair/sess1");
    view = null;
    render(<PairPhoneScreen sessionId="sess1" />);
    expect(await screen.findByText("Open this page by scanning the code on the laptop.")).toBeTruthy();
  });
});
