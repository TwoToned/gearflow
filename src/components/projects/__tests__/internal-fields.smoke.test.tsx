// @vitest-environment jsdom
/**
 * Internal on the Equipment tab's forms (rendered open, for real): the edit sheet's Internal box fires the ONE
 * `setInternalNative` closure from Save only when changed, in the order that keeps it exclusive with Optional; an
 * inherited verdict is words, not a box; the bulk dialog sends Internal as its own argument, never inside the patch.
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
import { BulkEditLineItemsDialog } from "../bulk-edit-line-items-dialog";
import { InternalToggle } from "../equipment-add-bar";
import type { LineItemData } from "../equipment-rows";

const gear = (over: Record<string, unknown> = {}) =>
  ({ id: "li1", description: "Shure SM58", quantity: 1, unitPrice: 25, modelId: "m1", type: "EQUIPMENT", ...over }) as unknown as LineItemData;

function renderEdit(item: LineItemData) {
  const calls: string[] = [];
  const onToggleInternal = vi.fn(() => {
    calls.push("internal");
    return Promise.resolve();
  });
  const onSubmit = vi.fn(() => {
    calls.push("patch");
    return Promise.resolve();
  });
  render(<EditLineItemDialog item={item} projectId="p1" isPending={false} onClose={() => {}} onSubmit={onSubmit} onToggleInternal={onToggleInternal} />);
  return { onToggleInternal, onSubmit, calls };
}

describe("Edit Item sheet: Internal", () => {
  it("ticking Internal then Save patches first, then runs the one Internal write; Optional is then off the table", async () => {
    const a = renderEdit(gear());
    fireEvent.click(screen.getByLabelText(/Internal \(never quoted or billed\)/));
    expect((screen.getByLabelText(/Optional item/) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(a.onToggleInternal).toHaveBeenCalledWith(expect.objectContaining({ id: "li1" })));
    expect(a.calls).toEqual(["patch", "internal"]);
  });

  it("Save without touching the box never runs the Internal write", async () => {
    const a = renderEdit(gear());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(a.onSubmit).toHaveBeenCalled());
    expect(a.onToggleInternal).not.toHaveBeenCalled();
  });

  it("leaving Internal runs the Internal write BEFORE the patch (so a ticked Optional is not refused)", async () => {
    const a = renderEdit(gear({ internal: true, internalSource: "line" }));
    fireEvent.click(screen.getByLabelText(/Internal \(never quoted or billed\)/));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(a.onSubmit).toHaveBeenCalled());
    expect(a.calls).toEqual(["internal", "patch"]);
  });

  it("an inherited verdict is words with no Internal box", () => {
    renderEdit(gear({ internal: true, internalSource: "category" }));
    expect(screen.queryByLabelText(/Internal \(never quoted or billed\)/)).toBeNull();
    expect(screen.getByText(/Internal \(from category\)/)).toBeTruthy();
  });

  it("a line that can never be Internal (a sale) shows no Internal box", () => {
    renderEdit(gear({ type: "SALE" }));
    expect(screen.queryByLabelText(/Internal \(never quoted or billed\)/)).toBeNull();
  });
});

describe("Bulk edit: Internal is its own argument, never in the patch", () => {
  it("Mark internal submits an empty patch and `true`", () => {
    const onSubmit = vi.fn();
    render(<BulkEditLineItemsDialog open onOpenChange={() => {}} count={2} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByLabelText("Internal"));
    fireEvent.click(screen.getByRole("button", { name: /Apply to 2 items/ }));
    expect(onSubmit).toHaveBeenCalledWith({}, true);
  });
});

describe("Add bar Internal toggle", () => {
  it("is plain component state", () => {
    const onChange = vi.fn();
    render(<InternalToggle checked={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

import { runBulkEdit, InternalWriteFailed } from "../use-equipment-bulk-writes";

describe("a failed Internal write stops the flow it is chained into", () => {
  it("bulk: a failed internal-first write sends no patch", async () => {
    const updateMany = vi.fn(async () => ({ updated: 2, skipped: 0 }));
    const setInternal = vi.fn(async () => false);
    await expect(runBulkEdit({ ids: ["a"], patch: { isOptional: true }, internal: false, hasPatch: true, setInternal, updateMany })).rejects.toBeInstanceOf(InternalWriteFailed);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("bulk: a failed trailing write rejects (no success), after the patch ran", async () => {
    const updateMany = vi.fn(async () => ({ updated: 2, skipped: 0 }));
    await expect(runBulkEdit({ ids: ["a"], patch: {}, internal: true, hasPatch: true, setInternal: async () => false, updateMany })).rejects.toBeInstanceOf(InternalWriteFailed);
    expect(updateMany).toHaveBeenCalledOnce();
  });

  it("edit sheet: a failed make-billable does not save", async () => {
    const onSubmit = vi.fn(() => Promise.resolve());
    const onToggleInternal = vi.fn(() => Promise.resolve(false));
    render(<EditLineItemDialog item={gear({ internal: true, internalSource: "line" })} projectId="p1" isPending={false} onClose={() => {}} onSubmit={onSubmit} onToggleInternal={onToggleInternal} />);
    fireEvent.click(screen.getByLabelText(/Internal \(never quoted or billed\)/));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onToggleInternal).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
