// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { AvailabilityBlockDialog } from "@/components/crew/record/availability-block-dialog";
import { MessageCrewDialog } from "@/components/crew/record/message-crew-dialog";

/** BK-P: the two new overlays are RENDERED OPEN (a Radix Dialog with its form), and each submits through its one write. */
const send = vi.hoisted(() => vi.fn(async () => ({ sent: 1, errors: [] as string[], total: 1 })));
const writes = vi.hoisted(() => ({ add: vi.fn(async () => ({ id: "n" })), update: vi.fn(async () => ({ id: "b1", changed: true, auditId: "aud" })), undoUpdate: vi.fn(async () => undefined) }));
const announce = vi.hoisted(() => vi.fn());
vi.mock("@/server/crew-communication", () => ({ sendCrewMessage: send }));
vi.mock("@/hooks/use-crew-availability-writes", () => ({ useCrewAvailabilityWrites: () => writes }));
vi.mock("@/lib/list-write-toast", () => ({ announceListWrite: announce }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }) }));

// Radix Select / Checkbox measure with ResizeObserver, which jsdom lacks.
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("MessageCrewDialog", () => {
  it("composes, confirms (no Undo), then sends once through sendCrewMessage", async () => {
    const onOpenChange = vi.fn();
    render(<MessageCrewDialog open onOpenChange={onOpenChange} recipients={[{ id: "c1", firstName: "Sam", email: "sam@x.com" }]} />);
    expect(screen.getByRole("heading", { name: "Message Sam" })).toBeTruthy();
    const send1 = screen.getByRole("button", { name: "Send…" }) as HTMLButtonElement;
    expect(send1.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Bring gloves" } });
    fireEvent.click(send1);
    expect(screen.getByText(/can't be unsent, so there is no Undo/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ crewMemberIds: ["c1"], message: "Bring gloves" }));
  });

  it("names a person with no email and never offers to send to them", () => {
    render(<MessageCrewDialog open onOpenChange={vi.fn()} recipients={[{ id: "c1", firstName: "Sam", email: null }]} />);
    expect(screen.getByText(/No email on file for Sam/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hi" } });
    expect((screen.getByRole("button", { name: "Send…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("AvailabilityBlockDialog", () => {
  const block = { id: "b1", type: "TENTATIVE", startDate: "2026-12-01T00:00:00.000Z", endDate: "2026-12-03T00:00:00.000Z", isAllDay: true, startTime: null, endTime: null, reason: "Trip" };

  it("edits a block through update and announces an exact Undo", async () => {
    const onSaved = vi.fn();
    render(<AvailabilityBlockDialog crewMemberId="cm1" block={block} open onOpenChange={vi.fn()} onSaved={onSaved} />);
    expect(screen.getByRole("heading", { name: "Edit availability block" })).toBeTruthy();
    expect((screen.getByDisplayValue("Trip") as HTMLInputElement).value).toBe("Trip");
    fireEvent.change(screen.getByDisplayValue("Trip"), { target: { value: "Holiday" } });
    fireEvent.click(screen.getByRole("button", { name: "Save block" }));
    await waitFor(() => expect(writes.update).toHaveBeenCalledTimes(1));
    expect(writes.update.mock.calls[0]).toEqual(["b1", expect.objectContaining({ reason: "Holiday" })]);
    await waitFor(() => expect(announce).toHaveBeenCalled());
    await (announce.mock.calls[0][0] as { performUndo: () => Promise<void> }).performUndo();
    expect(writes.undoUpdate).toHaveBeenCalledWith("b1", "aud");
    expect(writes.add).not.toHaveBeenCalled();
  });

  it("without a block it is the add form", () => {
    render(<AvailabilityBlockDialog crewMemberId="cm1" open onOpenChange={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Add availability block" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add block" })).toBeTruthy();
  });
});
