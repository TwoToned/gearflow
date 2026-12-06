// @vitest-environment jsdom
//
// UX fidelity (spec §8): the When cell (window + the truck's own time), the Charge cell (price,
// `on quote`, `cost $380 · 37%` under it), the type glyph, and Expand / Collapse all.
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { LineRowList } from "@/components/ui/line-row";
import { dayRangeLabel, daySpanLabel, type LogisticsService } from "@/lib/logistics-model";
import { logisticsPageMenu, type LogisticsPageCtx } from "@/lib/row-actions/logistics-page";
import { ChargeCell, TypeGlyph, WhenCell, serviceCells } from "../service-cells";
import { logisticsColumns, logisticsLeadColumn, serviceRow, whereLine } from "../service-rows";
import { useServiceExpansion } from "../logistics-state";
import { whereSubtitle } from "../where-subtitle";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

const svc = (over: Partial<LogisticsService> = {}): LogisticsService => ({
  id: "s1", type: "DELIVERY", title: "Delivery to Hilton", date: "2026-11-11T00:00:00.000Z", endDate: null, startTime: "07:00", endTime: "08:30",
  scheduledTime: "07:00", status: "PLANNED", address: "1 Pitt St", latitude: null, longitude: null, vehicleDescription: "Van 2",
  lineTotal: 600, costTotal: 380, crewCountRequired: 1, crewRole: null, crewAssignments: [], ...over,
});

describe("When cell", () => {
  it("prints the window and the truck time as its own line", () => {
    render(<WhenCell s={svc()} />);
    expect(screen.getByText("07:00 – 08:30")).toBeTruthy();
    expect(screen.getByText("drop 07:00")).toBeTruthy();
  });

  it("the where-line drops the truck time when the When cell carries it", () => {
    expect(whereLine(svc(), { truck: false })).toBe("1 Pitt St · Van 2");
    expect(whereLine(svc())).toBe("1 Pitt St · drop 07:00 · Van 2");
    expect(serviceRow(svc(), { showCost: false, cells: serviceCells(svc(), {}) }).subtitle).toBe("1 Pitt St · Van 2");
  });
});

describe("Charge cell", () => {
  it("shows the price with `on quote` and, with cost, `cost $380 · 37%`", () => {
    render(<ChargeCell s={svc()} showCost />);
    expect(screen.getByText("$600")).toBeTruthy();
    expect(screen.getByText("on quote")).toBeTruthy();
    expect(screen.getByText("cost $380 · 37%")).toBeTruthy();
  });

  it("hides the cost line unless asked, and when the server sent no cost", () => {
    const { rerender } = render(<ChargeCell s={svc()} showCost={false} />);
    expect(screen.queryByText(/cost \$/)).toBeNull();
    rerender(<ChargeCell s={svc({ costTotal: undefined })} showCost />);
    expect(screen.queryByText(/cost \$/)).toBeNull();
  });

  it("a negative margin is flagged, an unpriced service with a cost reads internal, never $0", () => {
    const { rerender } = render(<ChargeCell s={svc({ lineTotal: 300, costTotal: 380 })} showCost />);
    expect(screen.getByText("cost $380 · -27%").className).toContain("text-t-out");
    rerender(<ChargeCell s={svc({ lineTotal: null })} showCost={false} />);
    expect(screen.getByText("internal")).toBeTruthy();
    rerender(<ChargeCell s={svc({ lineTotal: null, costTotal: null })} showCost={false} />);
    expect(screen.queryByText("$0")).toBeNull();
  });
});

describe("type glyph", () => {
  it("is labelled with the type word", () => {
    render(<TypeGlyph type="BUMP_IN" />);
    expect(screen.getByRole("img", { name: "Bump in" })).toBeTruthy();
  });
});

describe("facts labels", () => {
  it("the rental range carries weekdays, the month once, and the day count", () => {
    expect(dayRangeLabel("2026-11-12", "2026-11-14")).toBe("Thu 12 – Sat 14 Nov");
    expect(dayRangeLabel("2026-11-30", "2026-12-02")).toBe("Mon 30 Nov – Wed 2 Dec");
    expect(daySpanLabel("2026-11-12", "2026-11-14")).toBe("3 days");
    expect(daySpanLabel("2026-11-12", "2026-11-12")).toBe("");
  });
});

describe("where-line node (L8)", () => {
  it("prints the same words as the plain subtitle, with a Directions link when the service has coordinates", () => {
    const withGeo = svc({ latitude: -33.8, longitude: 151.2 } as never);
    render(<>{whereSubtitle(withGeo, true)}</>);
    expect(screen.getByRole("link", { name: "Directions" }).getAttribute("href")).toContain("-33.8,151.2");
    expect(document.body.textContent).toContain(whereLine(withGeo, { truck: false }));
  });

  it("is absent with no address and no note, and has no link without coordinates", () => {
    expect(whereSubtitle(svc({ address: "", notes: "", vehicleDescription: "" } as never), true)).toBeUndefined();
    render(<>{whereSubtitle(svc({ latitude: null, longitude: null } as never), true)}</>);
    expect(screen.queryByRole("link", { name: "Directions" })).toBeNull();
  });
});

function ExpandHarness() {
  const s = svc({ crewAssignments: [{ id: "a1", status: "CONFIRMED", estimatedCost: 450, resolvedRate: 450, resolvedRateType: "DAILY", crewMember: { id: "m1", firstName: "Priya", lastName: "K", image: null } }] });
  const row = serviceRow(s, { showCost: false });
  const { expansion, expandAll: all } = useServiceExpansion([s]);
  return (
    <div>
      <button onClick={all.expandAll}>expand</button>
      <button onClick={all.collapseAll}>collapse</button>
      <LineRowList rows={[row]} columns={logisticsColumns()} leadColumn={logisticsLeadColumn} itemHeader="Service" expansion={expansion} />
    </div>
  );
}

describe("Expand all / Collapse all", () => {
  it("every row's crew starts open; Collapse all closes them and Expand all opens them again", async () => {
    const user = userEvent.setup();
    render(<ExpandHarness />);
    expect(screen.getByText("Priya K")).toBeTruthy();
    await user.click(screen.getByText("collapse"));
    expect(screen.queryByText("Priya K")).toBeNull();
    await user.click(screen.getByText("expand"));
    expect(screen.getByText("Priya K")).toBeTruthy();
  });
});

describe("page menu", () => {
  const ctx = (over: Partial<LogisticsPageCtx> = {}): LogisticsPageCtx => ({
    hasServices: true, hasWindow: true, offerCount: 0, clashCount: 0, crewCount: 1, showCost: false, canEditProject: true, canEditCrew: true,
    canSeeCost: true, onEditDates: vi.fn(), onGenerate: vi.fn(), onImport: vi.fn(), onToggleCost: vi.fn(), onCallSheet: vi.fn(), onPrint: vi.fn(),
    onMessage: vi.fn(), onRequestAvailability: vi.fn(), onOfferAll: vi.fn(), onTimelinePdf: vi.fn(), ...over,
  });
  const keys = (c: LogisticsPageCtx) => logisticsPageMenu(c).items.map((i) => i.key);

  it("always offers the timeline PDF; Expand / Collapse all exist only when there is something to expand", () => {
    expect(keys(ctx())).toContain("timeline-pdf");
    expect(keys(ctx())).not.toContain("expand-all");
    const withExpand = keys(ctx({ onExpandAll: vi.fn(), onCollapseAll: vi.fn() }));
    expect(withExpand).toEqual(expect.arrayContaining(["expand-all", "collapse-all"]));
  });
});
