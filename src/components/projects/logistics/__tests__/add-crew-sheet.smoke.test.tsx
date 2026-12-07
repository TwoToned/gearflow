// @vitest-environment jsdom
//
// Add crew (the Logistics redesign): To (a service or the whole job), Add as Pending / Confirmed,
// + New crew member, and ONE createManyNative call. Opened for real (a Radix Sheet with a Select).
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { LogisticsService } from "@/lib/logistics-model";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;

const h = vi.hoisted(() => ({ createMany: vi.fn(), undo: vi.fn(), crewCreate: vi.fn(), announce: vi.fn() }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("convex/react", () => ({
  useMutation: (ref: unknown) => (String(ref).includes("undo") ? h.undo : h.createMany),
}));
vi.mock("../../../../../convex/_generated/api", () => ({
  api: {
    crewAssignmentsWrites: { createManyNative: "createManyNative", undoCreateManyNative: "undoCreateManyNative" },
    crewAssignments: { membersForAssignment: "membersForAssignment" },
  },
}));
vi.mock("@/hooks/use-authed-query", () => ({
  useAuthedQuery: () => [
    { id: "m1", firstName: "Priya", lastName: "K", image: null, defaultDayRate: 450, defaultHourlyRate: null, crewRole: { id: "r", name: "Rigger" }, conflicts: [], isUnavailable: false, availability: "available", hasPreferredBlock: false },
    { id: "m2", firstName: "Sam", lastName: "D", image: null, defaultDayRate: null, defaultHourlyRate: null, crewRole: { id: "x", name: "Driver" }, conflicts: [], isUnavailable: false, availability: "available", hasPreferredBlock: false },
  ],
}));
vi.mock("@/lib/auth-client", () => ({ useSession: () => ({ data: { user: { id: "u1", name: "Al" } } }) }));
vi.mock("@/hooks/use-crew-writes", () => ({ useCrewWrites: () => ({ create: h.crewCreate }) }));
vi.mock("@/components/people/sheets/use-sheet-announce", () => ({ useSheetAnnounce: () => ({ created: h.announce }) }));
vi.mock("../use-logistics-writes", () => ({ refreshLogistics: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { AddCrewSheet, addCrewArgs } from "../add-crew-sheet";

const svc: LogisticsService = {
  id: "s1", type: "BUMP_IN", title: "Bump in", date: "2026-11-11T00:00:00.000Z", endDate: null, startTime: "08:00", endTime: "12:00",
  scheduledTime: null, status: "PLANNED", address: "", latitude: null, longitude: null, vehicleDescription: null,
  lineTotal: null, costTotal: null, crewCountRequired: 2, crewRole: { id: "r", name: "Rigger", color: null }, crewAssignments: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  h.createMany.mockResolvedValue({ created: [{ id: "c1", crewMemberId: "m1" }], skipped: [] });
});

function open(initialServiceId: string | null) {
  return render(
    <AddCrewSheet open onOpenChange={() => {}} orgId="o1" projectId="p1" services={[svc]} initialServiceId={initialServiceId} onRequestAvailability={() => {}} />,
  );
}

describe("addCrewArgs", () => {
  it("a service call names the service; a whole-job call sends none; the status rides along", () => {
    expect(addCrewArgs({ projectId: "p1", memberIds: ["m1"], serviceId: "s1", addAs: "CONFIRMED" })).toMatchObject({ serviceId: "s1", status: "CONFIRMED", items: [{ crewMemberId: "m1" }] });
    expect(addCrewArgs({ projectId: "p1", memberIds: ["m1"], serviceId: null, addAs: "PENDING" })).not.toHaveProperty("serviceId");
  });
});

describe("AddCrewSheet", () => {
  it("opens on the service, role-filtered, and adds the pick as Confirmed in one call", async () => {
    const user = userEvent.setup();
    open("s1");
    expect(screen.getByRole("heading", { name: "Add crew" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Add to" }).textContent).toMatch(/Bump in/);
    expect(screen.queryByText("Sam D")).toBeNull(); // the service's role filter is on
    await user.click(screen.getByRole("button", { name: "Confirmed — already booked" }));
    await user.click(screen.getByRole("checkbox", { name: "Pick Priya K" }));
    await user.click(screen.getByRole("button", { name: "Add 1" }));
    await waitFor(() => expect(h.createMany).toHaveBeenCalledTimes(1));
    expect(h.createMany.mock.calls[0][0]).toMatchObject({ orgId: "o1", projectId: "p1", serviceId: "s1", status: "CONFIRMED", items: [expect.objectContaining({ crewMemberId: "m1" })] });
  });

  it("the whole job: no service, every role listed", async () => {
    const user = userEvent.setup();
    open(null);
    expect(screen.getByRole("combobox", { name: "Add to" }).textContent).toMatch(/whole job/);
    await user.click(screen.getByRole("checkbox", { name: "Pick Sam D" }));
    await user.click(screen.getByRole("button", { name: "Add 1" }));
    await waitFor(() => expect(h.createMany).toHaveBeenCalledTimes(1));
    expect(h.createMany.mock.calls[0][0]).not.toHaveProperty("serviceId");
    expect(h.createMany.mock.calls[0][0].status).toBe("PENDING");
  });

  it("+ New crew member creates them through the People create and picks them", async () => {
    const user = userEvent.setup();
    h.crewCreate.mockResolvedValue({ id: "new1", auditId: "a1" });
    open("s1");
    await user.click(screen.getByRole("button", { name: "+ New crew member" }));
    await user.type(screen.getByRole("textbox", { name: "First name" }), "Lee");
    await user.type(screen.getByRole("textbox", { name: "Last name" }), "Wu");
    await user.click(screen.getByRole("button", { name: "Create and pick" }));
    await waitFor(() => expect(h.crewCreate).toHaveBeenCalledTimes(1));
    expect(h.announce).toHaveBeenCalledWith("crew member", "Lee Wu", { id: "new1", auditId: "a1" });
    await user.click(screen.getByRole("button", { name: "Add 1" }));
    await waitFor(() => expect(h.createMany).toHaveBeenCalledTimes(1));
    expect(h.createMany.mock.calls[0][0].items[0].crewMemberId).toBe("new1");
  });
});
