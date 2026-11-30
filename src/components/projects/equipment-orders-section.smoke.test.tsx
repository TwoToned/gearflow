// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { LineRowList, visibleRowIds } from "@/components/ui/line-row";
import { buildOrdersSection, type OrderSource } from "./equipment-orders-section";
import { equipmentColumns } from "./equipment-sections";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

const NOW = new Date("2026-06-10T00:00:00Z");
const order = (over: Partial<OrderSource> = {}): OrderSource => ({
  id: "o1",
  orderNumber: "SH-0001",
  status: "DRAFT",
  supplier: { name: "Acme Hire" },
  totalCharge: 500,
  totalCost: 300,
  _count: { items: 2 },
  ...over,
});

function setup(orders: OrderSource[]) {
  const onOpen = vi.fn();
  const onSetStatus = vi.fn();
  const section = buildOrdersSection(orders, { now: NOW, showCost: false, onOpen, onSetStatus })!;
  return { section, onOpen, onSetStatus };
}

describe("Orders section", () => {
  it("is absent with no orders, and its rows are selectable (the bar's Confirm n orders)", () => {
    expect(buildOrdersSection([], { now: NOW, showCost: false, onOpen: vi.fn(), onSetStatus: vi.fn() })).toBeNull();
    const { section } = setup([order()]);
    expect(visibleRowIds([section])).toEqual(["order-o1"]);
  });

  it("says what the prototype says: dates, items, ref, PO and paid tags, lines on the quote, cost only when visible", () => {
    const o = order({
      hireStart: "2026-06-12T00:00:00Z", hireEnd: "2026-06-14T00:00:00Z", supplierReference: "Q-77",
      hasPurchaseOrder: true, paymentStatus: "PARTIALLY_PAID", onQuoteItems: 2, fileCount: 1,
    });
    const hidden = buildOrdersSection([o], { now: NOW, showCost: false, onOpen: vi.fn(), onSetStatus: vi.fn() })!;
    const row = hidden.rows[0];
    expect(row.subtitle).toBe("12 June → 14 June · 2 items · ref Q-77 · 1 file");
    expect(row.tags).toEqual(["Acme Hire", "PO", "part paid"]);
    const numbered = buildOrdersSection([{ ...o, poNumber: "PO-0012" }], { now: NOW, showCost: false, onOpen: vi.fn(), onSetStatus: vi.fn() })!;
    expect(numbered.rows[0].tags).toContain("PO PO-0012");
    expect(row.facts.availability).toEqual({ kind: "text", label: "2 lines on the quote" });
    expect(row.cells).toBeUndefined();
    const shown = buildOrdersSection([o], { now: NOW, showCost: true, onOpen: vi.fn(), onSetStatus: vi.fn() })!;
    expect(Object.keys(shown.rows[0].cells ?? {})).toEqual(["cost", "margin"]);
  });

  it("the head carries a New order verb only when the caller may create one", () => {
    const base = { now: NOW, showCost: false, onOpen: vi.fn(), onSetStatus: vi.fn() };
    expect(buildOrdersSection([order()], base)!.section.menu).toBeUndefined();
    const onNew = vi.fn();
    expect(buildOrdersSection([order()], { ...base, onNew })!.section.menu?.items[0].label).toBe("New sub-hire order");
  });

  it("an ON_HIRE order past its end reads Overdue", () => {
    const { section } = setup([order({ status: "ON_HIRE", hireEnd: "2026-06-01T00:00:00Z" })]);
    expect(section.rows[0].status).toMatchObject({ label: "Overdue", intent: "error" });
  });

  it("renders as rows and the ⋯ opens with the next step, which fires the one status write", async () => {
    const { section, onSetStatus, onOpen } = setup([order()]);
    const user = userEvent.setup();
    render(<LineRowList sections={[section]} columns={equipmentColumns(false)} />);
    expect(screen.getByText("SH-0001")).toBeTruthy();
    expect(screen.getByText(/Acme Hire/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "SH-0001 actions" }));
    await waitFor(() => expect(screen.getByRole("menuitem", { name: /Confirm/ })).toBeTruthy());
    expect(screen.getByRole("menuitem", { name: /Open the order/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Cancel order/ })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: /Confirm/ }));
    expect(onSetStatus).toHaveBeenCalledWith("o1", "CONFIRMED");
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("a RETURNED order offers Edit only (absent, not disabled)", async () => {
    const { section } = setup([order({ status: "RETURNED" })]);
    const user = userEvent.setup();
    render(<LineRowList sections={[section]} columns={equipmentColumns(false)} />);
    await user.click(screen.getByRole("button", { name: "SH-0001 actions" }));
    await waitFor(() => expect(screen.getByRole("menuitem", { name: /Open the order/ })).toBeTruthy());
    expect(screen.queryByRole("menuitem", { name: /Cancel order/ })).toBeNull();
  });
});
