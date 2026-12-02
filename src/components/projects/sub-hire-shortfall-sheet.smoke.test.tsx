// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

import { buildGearLineActions } from "@/lib/row-actions/gear-line";
import type { LineItemData } from "./equipment-row-types";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const undo = vi.fn(async () => {});
const writes = {
  coverShortfall: vi.fn(async (_input: Record<string, unknown>) => ({ orderId: "o-new", itemId: "it1", createdOrder: true, undo })),
};
vi.mock("@/hooks/use-sub-hire-writes", () => ({ useSubHireWrites: () => writes }));
vi.mock("@/hooks/use-suppliers", () => ({ useSupplierSearch: () => [], useSupplier: () => undefined }));
vi.mock("@/hooks/use-server-query", () => ({
  useServerQuery: () => ({
    data: [
      { supplierId: "s1", lastUnitCost: 30, pricingType: "PER_DAY", supplier: { name: "Acme Hire" } },
      { supplierId: "s2", lastUnitCost: 45, pricingType: "FLAT", supplier: { name: "Beta AV" } },
    ],
  }),
}));
vi.mock("@/hooks/use-server-mutation", () => ({
  useServerMutation: (o: { mutationFn: () => Promise<unknown>; onSuccess?: (d: unknown) => void; onError?: (e: Error) => void }) => ({
    isPending: false,
    mutate: () => void o.mutationFn().then((d) => o.onSuccess?.(d), (e) => o.onError?.(e)),
  }),
}));
vi.mock("@/server/sub-hires", () => ({ getSupplierRateHistory: vi.fn() }));

import { SubHireShortfallSheet, shortfallWithCategory } from "./sub-hire-shortfall-sheet";

const ITEM = {
  id: "li1",
  modelId: "m1",
  description: "SM58",
  quantity: 5,
  unitPrice: 50,
  model: { name: "SM58" },
} as unknown as LineItemData;

describe("SubHireShortfallSheet", () => {
  it("opens prefilled, shows a live margin from the chip's cached rate, and writes through the existing mutations", async () => {
    const onClose = vi.fn();
    render(
      <SubHireShortfallSheet
        target={{ item: ITEM, short: 2 }}
        projectId="p1"
        hireStart={new Date("2026-06-01T00:00:00Z")}
        hireEnd={new Date("2026-06-04T00:00:00Z")}
        draftOrders={[]}
        onClose={onClose}
      />,
    );
    expect(screen.getByText(/Sub-hire 2 × SM58/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Acme Hire/ }));
    // cost 30 × 2 × 3 days = 180; charge 50 × 2 × 3 = 300; margin 120
    const margin = within(screen.getByLabelText("Live margin"));
    expect(margin.getByText(/40%/)).toBeTruthy();
    expect(screen.getByText(/Creates a new draft order/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add sub-hire" }));
    await waitFor(() => expect(writes.coverShortfall).toHaveBeenCalledTimes(1));
    // ONE atomic write: no separate create / addItem / quantity calls from the client
    expect(writes.coverShortfall).toHaveBeenCalledWith(
      expect.objectContaining({
        lineItemId: "li1",
        supplierId: "s1",
        draftOrderId: undefined,
        trimLine: true,
        item: expect.objectContaining({ modelId: "m1", quantity: 2, unitCost: 30, unitCharge: 50, duration: 3 }),
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("the documents flags ride in the ONE cover call, defaults included, with no second write", async () => {
    const update = vi.fn(async () => {});
    (writes as Record<string, unknown>).updateItem = update;
    writes.coverShortfall.mockClear();
    render(<SubHireShortfallSheet target={{ item: ITEM, short: 2 }} projectId="p1" draftOrders={[]} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Acme Hire/ }));
    expect(screen.getByRole("switch", { name: "Show on quote" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("switch", { name: "Show as sub-hired" }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Add sub-hire" }));
    await waitFor(() => expect(writes.coverShortfall).toHaveBeenCalledTimes(1));
    expect(writes.coverShortfall.mock.calls[0][0]).toMatchObject({ item: { showOnQuote: true, showOnDocs: false } });

    writes.coverShortfall.mockClear();
    fireEvent.click(screen.getByRole("switch", { name: "Show on quote" }));
    fireEvent.click(screen.getByRole("switch", { name: "Show as sub-hired" }));
    fireEvent.click(screen.getByRole("button", { name: "Add sub-hire" }));
    await waitFor(() => expect(writes.coverShortfall).toHaveBeenCalledTimes(1));
    expect(writes.coverShortfall.mock.calls[0][0]).toMatchObject({ item: { showOnQuote: false, showOnDocs: true } });
    expect(update).not.toHaveBeenCalled();
  });

  it("says where the covered units land: the short line's own category", () => {
    const target = shortfallWithCategory({ item: ITEM, short: 2 }, [{ name: "Audio", lineItems: [{ id: "li1" }] }]);
    expect(target?.categoryName).toBe("Audio");
    expect(shortfallWithCategory({ item: ITEM, short: 2 }, [{ name: "Audio", groups: [{ lineItems: [{ id: "li1" }] }] }])?.categoryName).toBe("Audio");
    expect(shortfallWithCategory({ item: ITEM, short: 2 }, [{ name: "Audio", lineItems: [{ id: "other" }] }])?.categoryName).toBeUndefined();
    render(<SubHireShortfallSheet target={target} projectId="p1" draftOrders={[]} onClose={vi.fn()} />);
    expect(screen.getByText(/Lands in Audio, next to this line/)).toBeTruthy();
  });

  it("appends to the supplier's existing draft order instead of creating one", () => {
    render(
      <SubHireShortfallSheet
        target={{ item: ITEM, short: 2 }}
        projectId="p1"
        draftOrders={[{ id: "o-draft", orderNumber: "SH-0007", supplierId: "s2" }]}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Beta AV/ }));
    expect(screen.getByText(/Adds to draft order SH-0007/)).toBeTruthy();
  });

  it("makes the order an explicit choice: New order beats the existing draft, and is what the write receives", async () => {
    render(
      <SubHireShortfallSheet
        target={{ item: ITEM, short: 2 }}
        projectId="p1"
        draftOrders={[{ id: "o-draft", orderNumber: "SH-0007", supplierId: "s2" }]}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Beta AV/ }));
    expect((screen.getByRole("radio", { name: /Add to draft order SH-0007/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "New order" }));
    expect(screen.getByText(/Creates a new draft order/)).toBeTruthy();
    writes.coverShortfall.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Add sub-hire" }));
    await waitFor(() => expect(writes.coverShortfall).toHaveBeenCalledTimes(1));
    expect(writes.coverShortfall.mock.calls[0][0].draftOrderId).toBeUndefined();
  });
});

describe("Sub-hire shortfall menu entry", () => {
  const row = { title: "SM58", modelId: "m1" };
  it("is present only when the caller wires it (a short line)", () => {
    const keys = (h?: () => void) => buildGearLineActions(row, { onSubHireShortfall: h }).items.map((i) => i.key);
    expect(keys(() => {})).toContain("sub-hire-shortfall");
    expect(keys(undefined)).not.toContain("sub-hire-shortfall");
  });
});
