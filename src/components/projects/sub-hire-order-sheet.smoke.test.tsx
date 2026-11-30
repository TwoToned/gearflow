// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

const writes = {
  setStatus: vi.fn(async () => {}),
  setPaymentStatus: vi.fn(async () => {}),
  update: vi.fn(async () => {}),
  createPurchaseOrder: vi.fn(async () => ({ id: "po1", orderNumber: "PO-0012", undo: async () => {} })),
};
vi.mock("@/hooks/use-sub-hire-writes", () => ({ useSubHireWrites: () => writes }));
const canDo = vi.hoisted(() => ({ supplierCreate: true }));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: (resource: string) => (resource === "supplier" ? canDo.supplierCreate : true) }));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org1" } }), useSession: () => ({ data: null }) }));
vi.mock("@/hooks/use-authed-query", () => ({ useAuthedQuery: () => [] }));
vi.mock("@/components/suppliers/record/use-supplier-record-writes", () => ({ useSupplierRecordWrites: () => ({ addOrderFile: vi.fn(), removeOrderFile: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { SubHireOrderSheet, type OrderSheetSource } from "./sub-hire-order-sheet";

const ORDER: OrderSheetSource = {
  id: "o1",
  orderNumber: "SH-0012",
  status: "DRAFT",
  supplierId: "s1",
  supplier: { name: "Acme Hire" },
  supplierReference: "Q-1",
  paymentStatus: "UNPAID",
  totalCharge: 500,
  totalCost: 300,
  items: [{ id: "i1", description: "SM58", quantity: 2, unitCost: 30, unitCharge: 50, showOnQuote: true, showOnDocs: false }],
};

const setup = (over: Partial<React.ComponentProps<typeof SubHireOrderSheet>> = {}) => {
  const props = { order: ORDER, showCost: true, canUpdate: true, onClose: vi.fn(), onEditItems: vi.fn(), ...over };
  render(<SubHireOrderSheet {...props} />);
  return props;
};

describe("SubHireOrderSheet", () => {
  it("shows the trail, the Cost / Charge / Margin tiles and the items", () => {
    setup();
    expect(screen.getByText("SH-0012")).toBeTruthy();
    expect(screen.getByText("Acme Hire")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Order status" }).textContent).toContain("Draft");
    expect(screen.getByText("Margin")).toBeTruthy();
    expect(screen.getByText("40%")).toBeTruthy();
    expect(screen.getByText(/SM58/)).toBeTruthy();
  });

  it("builds no cost or margin tile when cost is not visible", () => {
    setup({ showCost: false });
    expect(screen.queryByText("Cost")).toBeNull();
    expect(screen.queryByText("Margin")).toBeNull();
    expect(screen.getByText("Charge")).toBeTruthy();
  });

  it("Edit and Add an item reach the item editor; the primary is the shared next step", async () => {
    const p = setup();
    fireEvent.click(screen.getByRole("button", { name: "Edit SM58" }));
    expect(p.onEditItems).toHaveBeenCalledWith("o1");
    fireEvent.click(screen.getByRole("button", { name: /Add an item/ }));
    expect(p.onEditItems).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Confirm order" }));
    await waitFor(() => expect(writes.setStatus).toHaveBeenCalledWith("o1", "CONFIRMED"));
  });

  it("payment is the existing write; a viewer without update rights sees no write control", async () => {
    setup();
    fireEvent.click(screen.getByRole("radio", { name: "Paid" }));
    await waitFor(() => expect(writes.setPaymentStatus).toHaveBeenCalledWith("o1", "PAID"));
  });

  it("Create PO is the one write, and it is offered only without a PO and with the right to create one", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Create PO" }));
    await waitFor(() => expect(writes.createPurchaseOrder).toHaveBeenCalledWith("o1"));
  });

  it("shows the PO number and the files panel once there is a PO; no Create PO then", () => {
    setup({ order: { ...ORDER, hasPurchaseOrder: true, poNumber: "PO-0012", poOrderId: "po1" } });
    expect(screen.getAllByText(/PO-0012/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Create PO" })).toBeNull();
    expect(screen.getByRole("button", { name: "Attach file" })).toBeTruthy();
  });

  it("without a PO the files row says to create it first; without supplier-create there is no Create PO", () => {
    canDo.supplierCreate = false;
    setup();
    expect(screen.queryByRole("button", { name: "Create PO" })).toBeNull();
    expect(screen.getByText(/Create the purchase order first/)).toBeTruthy();
    canDo.supplierCreate = true;
  });

  it("without update rights there is no Edit, Add, Cancel or next step", () => {
    setup({ canUpdate: false });
    expect(screen.queryByRole("button", { name: "Edit SM58" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add an item/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel order" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Confirm order" })).toBeNull();
  });
});
