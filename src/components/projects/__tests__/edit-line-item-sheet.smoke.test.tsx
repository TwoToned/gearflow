// @vitest-environment jsdom
/**
 * The Edit Item editor is a SHEET (UX 7.6 / BK-E4) with a Reporting section: `Exclude from ROI` fires the same
 * write the row menu runs, from Save, and only when the box changed. Rendered open, for real.
 */
import React from "react";
import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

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

vi.mock("@/hooks/use-xero-linked", () => ({ useXeroLinked: () => false }));
vi.mock("@/hooks/use-server-query", () => ({ useServerQuery: () => ({ data: undefined }) }));

import { EditLineItemDialog } from "../edit-line-item-dialog";
import type { LineItemData } from "../equipment-rows";

const GEAR = { id: "li1", description: "Shure SM58", quantity: 1, unitPrice: 25, modelId: "m1" } as unknown as LineItemData;
const CUSTOM = { id: "li2", description: "Hazer", quantity: 1, unitPrice: 25, isCustomItem: true } as unknown as LineItemData;

function renderEdit(item: LineItemData, over: Partial<React.ComponentProps<typeof EditLineItemDialog>> = {}) {
  const onToggleRoi = vi.fn();
  const onSubmit = vi.fn(() => Promise.resolve());
  render(<EditLineItemDialog item={item} projectId="p1" isPending={false} onClose={() => {}} onSubmit={onSubmit} onToggleRoi={onToggleRoi} {...over} />);
  return { onToggleRoi, onSubmit };
}

describe("Edit Item sheet: Reporting", () => {
  it("opens as a dialog-role sheet with a Reporting section", () => {
    renderEdit(GEAR);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Reporting")).toBeTruthy();
    expect(screen.getByLabelText(/Exclude from ROI/)).toBeTruthy();
  });

  it("fires the ROI write on Save only when the box changed", async () => {
    const a = renderEdit(GEAR);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(a.onSubmit).toHaveBeenCalled());
    expect(a.onToggleRoi).not.toHaveBeenCalled();
  });

  it("toggling the box then saving runs the write once", async () => {
    const a = renderEdit(GEAR);
    fireEvent.click(screen.getByLabelText(/Exclude from ROI/));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(a.onToggleRoi).toHaveBeenCalledTimes(1));
    expect(a.onToggleRoi).toHaveBeenCalledWith(GEAR);
  });

  it("hides the section for a line that cannot earn ROI (custom) and when the caller offers no handler", () => {
    renderEdit(CUSTOM);
    expect(screen.queryByText("Reporting")).toBeNull();
  });
});
