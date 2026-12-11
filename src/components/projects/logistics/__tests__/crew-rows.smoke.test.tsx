// @vitest-environment jsdom
//
// The Crew view (every call on the job in one list). The crew under a service now fold into the day
// card's crew panel: `day-cards.smoke.test.tsx`. Menus are exercised by OPENING them.
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { CrewView, crewRow as crewViewRow, groupCrewByDay, projectCrewSummary, type CrewAssignmentRow } from "../crew-view";
import { useRowSelection } from "@/lib/primitives/use-row-selection";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

const crewRow = (id: string, over: Partial<CrewAssignmentRow> = {}): CrewAssignmentRow => ({
  id, status: "PENDING", phase: "BUMP_IN", serviceId: "s1", startDate: "2026-11-11T00:00:00.000Z", endDate: "2026-11-11T00:00:00.000Z",
  startTime: "08:00", endTime: "12:00", estimatedCost: 450,
  crewMember: { id: `m-${id}`, firstName: id, lastName: "K", email: "a@b.c" }, crewRole: { id: "r", name: "Rigger" }, service: { id: "s1", title: "Bump in" },
  ...over,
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
