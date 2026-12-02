// @vitest-environment jsdom
//
// Bulk `Sub-hire n short` (Schedule Gear): rendered OPEN. Per-model supplier chip + cost, then ONE
// all-or-nothing write whose payload carries each job's own shortfall; the toast offers the one Undo.
import React from "react";
import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

const cover = vi.hoisted(() => vi.fn());
const undo = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: toastSuccess, error: vi.fn() }) }));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org1" } }) }));
vi.mock("@/hooks/use-sub-hire-writes", () => ({ useSubHireWrites: () => ({ coverShortfallMany: cover }) }));
vi.mock("@/hooks/use-suppliers", () => ({ useSupplierSearch: () => [], useSupplier: () => undefined }));
vi.mock("@/hooks/use-server-query", () => ({
  useServerQuery: () => ({ data: [{ supplierId: "s1", lastUnitCost: 40, pricingType: "FLAT", supplier: { name: "Scene Change" } }] }),
}));
vi.mock("@/server/sub-hires", () => ({ getSupplierRateHistory: vi.fn() }));

import { SubHireShortDialog } from "../sub-hire-short-dialog";

const models = [
  { modelId: "m1", name: "EM4 receiver", qty: 2, dayStart: 0, jobs: [{ id: "p1", name: "Gala", projectNumber: "#1", qty: 2 }] },
];

describe("SubHireShortDialog (smoke)", () => {
  it("needs a supplier + cost, then writes once with the jobs' own shortfalls and offers one Undo", async () => {
    undo.mockResolvedValue(undefined);
    cover.mockResolvedValue({ covers: [{ orderId: "o1", itemId: "i1", createdOrder: true }], undo });
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<SubHireShortDialog models={models} onClose={onClose} />);

    const go = await screen.findByRole("button", { name: "Sub-hire 1 short" });
    expect((go as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole("button", { name: /Scene Change/ }));
    expect((go as HTMLButtonElement).disabled).toBe(false);
    await user.click(go);

    expect(cover).toHaveBeenCalledWith([{ modelId: "m1", supplierId: "s1", pricingType: "FLAT", unitCost: 40, duration: 1, jobs: [{ projectId: "p1", quantity: 2 }] }]);
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    const opts = toastSuccess.mock.calls[0][1] as { action: { label: string; onClick: () => void } };
    expect(opts.action.label).toBe("Undo");
    opts.action.onClick();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });
});
