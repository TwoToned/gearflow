// @vitest-environment jsdom
//
// "Use phone as scanner" (FEATUREDOCS/85): the laptop button is plain until pressed (no Convex until then), the QR
// it shows holds this origin's pairing URL, Allow answers the phone by name, and each read the phone sends runs
// through the dock's own onScan, once, in order, with its result written back.
import React from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

type View = {
  status: string;
  endWords: string | null;
  expiresAt: number;
  phoneUserName: string | null;
  phoneDeviceLabel: string | null;
  pending: { eventId: string; seq: number; raw: string }[];
};
let view: View | undefined;
const calls: { name: string; args: Record<string, unknown> }[] = [];
const named = (name: string) => calls.filter((c) => c.name === name);

vi.mock("convex/react", () => ({
  useQuery: (_fn: unknown, args: unknown) => (args === "skip" ? undefined : view),
  useMutation: (fn: { _name?: string } & Record<string, unknown>) => {
    const name = String((fn as unknown as { name?: string })?.name ?? fn);
    return async (args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (name.includes("createNative")) return { sessionId: "sess1", expiresAt: Date.now() + 120_000 };
      return { ok: true, status: "active", open: true };
    };
  },
}));
vi.mock("../../../../convex/_generated/api", () => ({
  api: {
    scanSessions: {
      createNative: { name: "createNative" },
      respondNative: { name: "respondNative" },
      heartbeatNative: { name: "heartbeatNative" },
      endNative: { name: "endNative" },
      resolveScanNative: { name: "resolveScanNative" },
      laptopView: { name: "laptopView" },
    },
  },
}));
vi.mock("react-qr-code", () => ({ default: ({ value }: { value: string }) => <svg data-testid="qr" data-value={value} /> }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

import { PhoneScannerButton } from "@/components/scanner/phone-scanner";

beforeEach(() => {
  calls.length = 0;
  view = undefined;
});

describe("PhoneScannerButton", () => {
  it("does nothing until pressed, then shows a same-origin pairing QR", async () => {
    render(<PhoneScannerButton onScan={() => {}} />);
    expect(calls).toHaveLength(0);
    view = { status: "waiting", endWords: null, expiresAt: Date.now() + 120_000, phoneUserName: null, phoneDeviceLabel: null, pending: [] };
    await userEvent.click(screen.getByRole("button", { name: "Use phone as scanner" }));
    await waitFor(() => expect(named("createNative")).toHaveLength(1));
    expect(named("createNative")[0]!.args.secretHash).toMatch(/^[0-9a-f]{64}$/);
    const qr = await screen.findByTestId("qr");
    expect(qr.getAttribute("data-value")).toMatch(new RegExp(`^${window.location.origin}/pair/sess1#[A-Za-z0-9_-]{22}$`));
  });

  it("names the phone, allows it, and runs each read through onScan once, in order", async () => {
    const seen: string[] = [];
    const onScan = vi.fn((raw: string) => {
      seen.push(raw);
      return raw === "BAD" ? { tone: "error" as const, message: "Not on this job" } : undefined;
    });
    view = { status: "requested", endWords: null, expiresAt: 0, phoneUserName: "Sam", phoneDeviceLabel: "iPhone", pending: [] };
    const { rerender } = render(<PhoneScannerButton onScan={onScan} />);
    await userEvent.click(screen.getByRole("button", { name: "Use phone as scanner" }));
    expect(await screen.findByText("Sam's iPhone")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(named("respondNative")[0]!.args).toEqual({ sessionId: "sess1", answer: "allow" });

    view = {
      ...view,
      status: "active",
      pending: [
        { eventId: "e1", seq: 1, raw: "A-1" },
        { eventId: "e2", seq: 2, raw: "BAD" },
      ],
    };
    rerender(<PhoneScannerButton onScan={onScan} />);
    await waitFor(() => expect(named("resolveScanNative")).toHaveLength(2));
    // The same pending list again (before the server drops them) does not run them twice.
    rerender(<PhoneScannerButton onScan={onScan} />);
    await act(async () => {});
    expect(seen).toEqual(["A-1", "BAD"]);
    expect(named("resolveScanNative").map((c) => [c.args.eventId, c.args.tone, c.args.message])).toEqual([
      ["e1", "ok", "Sent to the laptop"],
      ["e2", "error", "Not on this job"],
    ]);
  });
});
