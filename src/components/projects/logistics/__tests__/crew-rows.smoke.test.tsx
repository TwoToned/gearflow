// @vitest-environment jsdom
//
// UX fidelity (spec §8): crew rows under a service (status that is a menu, ⋯ with the call verbs,
// rate per unit, `+ Add crew · n needed`), the service row's crew cell, and the Project crew table.
// Menus are exercised by OPENING them.
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { LogisticsService } from "@/lib/logistics-model";
import { crewActions } from "@/lib/row-actions/crew";
import { LineRowList } from "@/components/ui/line-row";
import { logisticsColumns, logisticsLeadColumn, serviceRow } from "../service-rows";
import { serviceCells } from "../service-cells";
import { crewChildRows } from "../crew-children";
import { ProjectCrewSection, projectCrewSummary } from "../project-crew";
import type { CrewAssignmentRow } from "../people-view";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

const member = (id: string, first: string) => ({ id, firstName: first, lastName: "K", image: null });
const service = (over: Partial<LogisticsService> = {}): LogisticsService => ({
  id: "s1", type: "BUMP_IN", title: "Bump in", date: "2026-11-11T00:00:00.000Z", endDate: null, startTime: "08:00", endTime: "12:00",
  scheduledTime: null, status: "CONFIRMED", address: "1 Pitt St", latitude: null, longitude: null, vehicleDescription: null,
  lineTotal: 600, costTotal: 380, crewCountRequired: 3, crewRole: { id: "r", name: "Rigger", color: null },
  crewAssignments: [
    { id: "a1", status: "CONFIRMED", estimatedCost: 450, resolvedRate: 450, resolvedRateType: "DAILY", crewMember: member("m1", "Priya") },
    { id: "a2", status: "PENDING", estimatedCost: 450, resolvedRate: 450, resolvedRateType: "DAILY", crewMember: member("m2", "Sam") },
  ],
  ...over,
});
const crewRow = (id: string, over: Partial<CrewAssignmentRow> = {}): CrewAssignmentRow => ({
  id, status: "PENDING", phase: "BUMP_IN", serviceId: "s1", startDate: "2026-11-11T00:00:00.000Z", endDate: "2026-11-11T00:00:00.000Z",
  startTime: "08:00", endTime: "12:00", estimatedCost: 450,
  crewMember: { id: `m-${id}`, firstName: id, lastName: "K", email: "a@b.c" }, crewRole: { id: "r", name: "Rigger" }, service: { id: "s1", title: "Bump in" },
  ...over,
});

function Harness({ s, canEdit = true, onSetStatus = vi.fn(), onAddCrew = vi.fn() }: { s: LogisticsService; canEdit?: boolean; onSetStatus?: (...a: unknown[]) => void; onAddCrew?: () => void }) {
  const crew = new Map([["a1", crewRow("a1", { status: "CONFIRMED" })], ["a2", crewRow("a2", { status: "PENDING" })]]);
  const row = serviceRow(s, {
    showCost: false,
    cells: serviceCells(s, {}),
    crewChildren: crewChildRows(s, {
      crewById: crew,
      conflicts: { a2: { severity: "hard", label: "Booked: #2338 Hilton" } },
      menuFor: (a) => crewActions({ id: a.id, name: a.crewMember.firstName, status: a.status }, { onSendOffer: () => {}, onSetStatus: () => {}, onRemove: () => {} }),
      onSetStatus: canEdit ? onSetStatus : undefined,
      onAddCrew: canEdit ? onAddCrew : undefined,
      onRequestAvailability: canEdit ? () => {} : undefined,
    }),
  });
  return <LineRowList rows={[row]} columns={logisticsColumns()} leadColumn={logisticsLeadColumn} itemHeader="Service" />;
}

describe("crew rows under a service", () => {
  it("the crew cell shows the role, the count, what is needed and what is still to offer", () => {
    render(<Harness s={service()} />);
    expect(screen.getByText("Rigger")).toBeTruthy();
    expect(screen.getByText("2 of 3")).toBeTruthy();
    expect(screen.getByText("1 needed")).toBeTruthy();
    expect(screen.getByText("1 to offer")).toBeTruthy();
  });

  it("expanding lists each call with its rate per unit, the booked tag, and the add-crew footer", async () => {
    const user = userEvent.setup();
    const onAddCrew = vi.fn();
    render(<Harness s={service()} onAddCrew={onAddCrew} />);
    await user.click(screen.getByRole("button", { name: "Expand" }));
    expect(screen.getAllByText("$450/day").length).toBe(2);
    expect(screen.getByText(/Booked: #2338 Hilton/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "+ Add crew · 1 needed" }));
    expect(onAddCrew).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Request availability" })).toBeTruthy();
  });

  it("a call's status is a menu of the OTHER statuses, and picking one reports the call and the status", async () => {
    const user = userEvent.setup();
    const onSetStatus = vi.fn();
    render(<Harness s={service()} onSetStatus={onSetStatus} />);
    await user.click(screen.getByRole("button", { name: "Expand" }));
    await user.click(screen.getByRole("button", { name: "Sam K status" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: "Pending" })).toBeNull();
    await user.click(within(menu).getByRole("menuitem", { name: "Offered" }));
    expect(onSetStatus).toHaveBeenCalledWith(expect.objectContaining({ id: "a2" }), "OFFERED");
  });

  it("the crew row ⋯ (its own column, not the status cell) carries the call verbs: a PENDING call can be sent an offer, removal is last", async () => {
    const user = userEvent.setup();
    render(<Harness s={service()} />);
    await user.click(screen.getByRole("button", { name: "Expand" }));
    await user.click(screen.getByRole("button", { name: "Sam K actions" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: /Send offer/ })).toBeTruthy();
    const items = within(menu).getAllByRole("menuitem");
    expect(items[items.length - 1].textContent).toMatch(/Remove from this job/);
  });

  it("pay withheld: no rate prints, and a caller who cannot edit crew gets plain words, not controls", async () => {
    const user = userEvent.setup();
    const redacted = service({
      crewAssignments: [{ id: "a1", status: "CONFIRMED", crewMember: member("m1", "Priya") }],
    });
    render(<Harness s={redacted} canEdit={false} />);
    await user.click(screen.getByRole("button", { name: "Expand" }));
    expect(screen.queryByText(/\/day/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Priya K status" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add crew/ })).toBeNull();
  });
});

describe("Project crew", () => {
  it("summarises the crew, and labour only when every row carries its pay", () => {
    expect(projectCrewSummary([crewRow("a", { status: "CONFIRMED" }), crewRow("b")])).toBe("2 on the job · 1 confirmed · est. labour $900.00");
    const { estimatedCost: _e, ...noPay } = crewRow("c");
    void _e;
    expect(projectCrewSummary([crewRow("a"), noPay as CrewAssignmentRow])).toBe("2 on the job · 0 confirmed");
  });

  it("lists role, service and availability, offers Offer all · n, and its status is a menu", async () => {
    const user = userEvent.setup();
    const onOfferAll = vi.fn();
    const onSetStatus = vi.fn();
    render(
      <ProjectCrewSection
        crew={[crewRow("Sam"), crewRow("Priya", { status: "CONFIRMED" })]}
        services={[service()]}
        conflicts={{ Sam: { severity: "soft", label: "Pencilled: #2411" } }}
        menuFor={() => undefined}
        onSetStatus={onSetStatus}
        onOpen={() => {}}
        offerCount={1}
        onOfferAll={onOfferAll}
        onMessage={() => {}}
        onRequestAvailability={() => {}}
        onCallSheet={() => {}}
      />,
    );
    expect(screen.getByRole("heading", { name: /Project crew/ })).toBeTruthy();
    expect(screen.getByText("Pencilled: #2411")).toBeTruthy();
    for (const h of ["Role", "Service", "When", "Availability", "Status"]) expect(screen.getAllByText(h).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Offer all · 1" }));
    expect(onOfferAll).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Call sheet" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Sam K status" }));
    await user.click(await screen.findByRole("menuitem", { name: "Offered" }));
    expect(onSetStatus).toHaveBeenCalledWith(expect.objectContaining({ id: "Sam" }), "OFFERED");
  });
});
