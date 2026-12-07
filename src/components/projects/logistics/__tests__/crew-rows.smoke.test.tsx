// @vitest-environment jsdom
//
// UX fidelity (spec §8): crew rows under a service (status that is a menu, ⋯ with the call verbs,
// rate per unit, `+ Add crew` under every service), the service row's crew cell, and the Crew view.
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
import { CrewView, crewRow as crewViewRow, groupCrewByDay, projectCrewSummary, type CrewAssignmentRow } from "../crew-view";
import { useRowSelection } from "@/lib/primitives/use-row-selection";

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
    // The menu says what a hand-set does: no mail.
  });

  it("the status menu says nobody is emailed", async () => {
    const user = userEvent.setup();
    render(<Harness s={service()} />);
    await user.click(screen.getByRole("button", { name: "Expand" }));
    await user.click(screen.getByRole("button", { name: "Priya K status" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText("Sets the status. Nobody is emailed.")).toBeTruthy();
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Pending", "Offered", "Accepted", "Declined", "Cancelled", "Completed"]);
  });

  it("a fully crewed service still offers + Add crew, and a service with no crew is expandable to add some", async () => {
    const user = userEvent.setup();
    const full = service({ crewCountRequired: 2, crewAssignments: service().crewAssignments.map((a) => ({ ...a, status: "CONFIRMED" })) });
    const { unmount } = render(<Harness s={full} />);
    await user.click(screen.getByRole("button", { name: "Expand" }));
    expect(screen.getByRole("button", { name: "+ Add crew" })).toBeTruthy();
    unmount();
    render(<Harness s={service({ crewCountRequired: 0, crewAssignments: [] })} />);
    await user.click(screen.getByRole("button", { name: "Expand" }));
    expect(screen.getByRole("button", { name: "+ Add crew" })).toBeTruthy();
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

describe("Crew view", () => {
  it("summarises the crew, and labour only when every row carries its pay", () => {
    expect(projectCrewSummary([crewRow("a", { status: "CONFIRMED" }), crewRow("b")])).toBe("2 on the job · 1 confirmed · est. labour $900.00");
    const { estimatedCost: _e, ...noPay } = crewRow("c");
    void _e;
    expect(projectCrewSummary([crewRow("a"), noPay as CrewAssignmentRow])).toBe("2 on the job · 0 confirmed");
  });

  it("groups calls by the day they start, Whole job last for calls on no service", () => {
    const g = groupCrewByDay([
      crewRow("late", { startDate: "2026-11-13T00:00:00.000Z" }),
      crewRow("job", { serviceId: null, service: null, startDate: null }),
      crewRow("early"),
      crewRow("pm", { isProjectManager: true }),
    ]);
    expect(g.map((x) => x.key)).toEqual(["2026-11-11", "2026-11-13", "whole"]);
    expect(g[2].title).toBe("Whole job");
    expect(g[0].rows.map((r) => r.id)).toEqual(["pm", "early"]);
  });

  function View({ onSetStatus, onOffer }: { onSetStatus: (id: string, st: string) => void; onOffer: () => void }) {
    const rows = [crewRow("Sam"), crewRow("Priya", { status: "CONFIRMED" }), crewRow("Jo", { serviceId: null, service: null })];
    const selection = useRowSelection(rows.map((r) => r.id));
    return (
      <CrewView
        rows={rows}
        selection={selection}
        rowFor={(a) => crewViewRow(a, { conflict: a.id === "Sam" ? { severity: "soft", label: "Pencilled: #2411" } : undefined, onSetStatus: (st) => onSetStatus(a.id, st) })}
        offerCount={1}
        onOffer={onOffer}
        onMessage={() => {}}
      />
    );
  }

  it("lists Name · Role · Service · When · Status, flags clashes, sends offers, and its status is a menu", async () => {
    const user = userEvent.setup();
    const onSetStatus = vi.fn();
    const onOffer = vi.fn();
    render(<View onSetStatus={onSetStatus} onOffer={onOffer} />);
    for (const h of ["Name", "Role", "Service", "When", "Status"]) expect(screen.getAllByText(h).length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: /Whole job/ })).toBeTruthy();
    expect(screen.getByText("Pencilled: #2411")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send 1 offer" }));
    expect(onOffer).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Sam K status" }));
    await user.click(await screen.findByRole("menuitem", { name: "Confirmed" }));
    expect(onSetStatus).toHaveBeenCalledWith("Sam", "CONFIRMED");
  });
});
