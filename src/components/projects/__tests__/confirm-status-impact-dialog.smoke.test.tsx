// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

import { ConfirmStatusImpactDialog } from "@/components/projects/confirm-status-impact-dialog";

describe("ConfirmStatusImpactDialog smoke", () => {
  it("renders without throwing, showing both hard-overbooking and unconfirmed-crew impact", () => {
    render(
      <ConfirmStatusImpactDialog
        open
        impact={{ hardOverbookingModelCount: 2, hardOverbookingQty: 5, unconfirmedCrewCount: 3 }}
        pending={false}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText(/2 models would go/)).toBeTruthy();
    expect(screen.getByText(/3 crew assignments on this project aren't confirmed yet/)).toBeTruthy();
  });

  it("calls onConfirm when 'Confirm anyway' is clicked", () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmStatusImpactDialog
        open
        impact={{ hardOverbookingModelCount: 1, hardOverbookingQty: 1, unconfirmedCrewCount: 0 }}
        pending={false}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("Confirm anyway"));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("calls onCancel when 'Cancel' is clicked", () => {
    const onCancel = vi.fn();
    render(
      <ConfirmStatusImpactDialog
        open
        impact={{ hardOverbookingModelCount: 1, hardOverbookingQty: 1, unconfirmedCrewCount: 0 }}
        pending={false}
        onConfirm={vi.fn()}
        onCancel={onCancel}
      />,
    );
    fireEvent.click(screen.getByText("Cancel"));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("closing a job with gear out says it stays overdue and proceeds on 'Mark Completed anyway'", () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmStatusImpactDialog
        open
        impact={{ hardOverbookingModelCount: 0, hardOverbookingQty: 0, unconfirmedCrewCount: 0, gearOutLines: 6, closingTo: "COMPLETED" }}
        pending={false}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("This job still has gear out")).toBeTruthy();
    expect(screen.getByText(/6 items are still out\. Marking the job Completed doesn't return them/)).toBeTruthy();
    fireEvent.click(screen.getByText("Mark Completed anyway"));
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});
