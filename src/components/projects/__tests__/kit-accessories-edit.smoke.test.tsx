// @vitest-environment jsdom
/**
 * The Edit accessories dialog on a KIT line seeds from the kit's extras through the REAL `useAccessoryPlanEditor`
 * (only the query layer is mocked), and the Edit Item sheet offers the same editor for a kit line.
 */
import React from "react";
import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";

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

const ROWS = [
  { id: "r1", kitId: "kit1", bulkAssetId: "ba-1", quantity: 2, inclusion: "DEFAULT" },
  { id: "r2", kitId: "kit1", name: "Gaffer tape", quantity: 1, inclusion: "OPTIONAL" },
];
vi.mock("@/hooks/use-authed-query", () => ({
  useAuthedQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    if (name === "kitAccessories:listByKit") return ROWS;
    if (name === "bulkAssets:listByIds") return [{ id: "ba-1", assetTag: "XLR-BIN" }];
    if (name === "projectLineItems:getById") return { id: "k1", accessoryPlan: { excluded: [], added: [{ bulkAssetId: "k:r2" }] } };
    return undefined;
  },
}));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org1" } }) }));
vi.mock("@/hooks/use-server-query", () => ({ useServerQuery: () => ({ data: undefined }) }));
vi.mock("@/hooks/use-line-item-writes", () => ({ useLineItemWrites: () => ({ enabled: true, updateAccessoryPlan: vi.fn() }) }));
vi.mock("@/hooks/use-server-mutation", () => ({ useServerMutation: () => ({ isPending: false, mutate: () => {} }) }));
vi.mock("@/hooks/use-xero-linked", () => ({ useXeroLinked: () => false }));

import { EditAccessoryPlanDialog } from "../edit-accessory-plan-dialog";
import { EditLineItemDialog } from "../edit-line-item-dialog";
import type { LineItemData } from "../equipment-rows";

const KIT_LINE = { id: "k1", description: "Mic kit", kitId: "kit1", quantity: 1, unitPrice: 10 } as unknown as LineItemData;

describe("kit line accessories editor", () => {
  it("seeds the dialog from the kit's extras and the line's own plan", async () => {
    render(<EditAccessoryPlanDialog item={KIT_LINE} onClose={() => {}} />);
    expect(await screen.findByText(/XLR-BIN/)).toBeTruthy();
    const boxes = screen.getAllByRole("checkbox");
    // Default ticked (not excluded), Optional ticked (added by the stored plan).
    expect(boxes.map((b) => b.getAttribute("aria-checked"))).toEqual(["true", "true"]);
    expect(screen.getByText(/Gaffer tape/)).toBeTruthy();
  });

  it("the Edit Item sheet omits it for a kit line with no extras", () => {
    render(<EditLineItemDialog item={KIT_LINE} projectId="p1" isPending={false} onClose={() => {}} onSubmit={() => Promise.resolve()} onEditAccessories={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Edit accessories/ })).toBeNull();
  });

  it("the Edit Item sheet offers Edit accessories for a kit line with extras", () => {
    render(<EditLineItemDialog item={KIT_LINE} projectId="p1" isPending={false} onClose={() => {}} onSubmit={() => Promise.resolve()} onEditAccessories={vi.fn()} kitHasAccessories />);
    expect(screen.getByRole("button", { name: /Edit accessories/ })).toBeTruthy();
  });
});
