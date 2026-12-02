// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { CaseDeleteBlockedDialog } from "./case-delete-blocked-dialog";

afterEach(cleanup);

describe("CaseDeleteBlockedDialog", () => {
  it("says what blocks the delete and links to the warehouse page", () => {
    render(<CaseDeleteBlockedDialog target={{ id: "c1", label: "LX-04", packed: 2 }} projectId="p1" onClose={vi.fn()} />);
    expect(screen.getByText("LX-04 can’t be deleted yet")).toBeTruthy();
    expect(screen.getByText(/2 lines are packed in it/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open the warehouse page/ }).getAttribute("href")).toBe("/warehouse/p1");
  });

  it("singular wording for one line, OK closes, nothing renders without a target", () => {
    const onClose = vi.fn();
    const { rerender } = render(<CaseDeleteBlockedDialog target={{ id: "c1", label: "LX-04", packed: 1 }} projectId="p1" onClose={onClose} />);
    expect(screen.getByText(/1 line is packed in it\. Unpack it/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(onClose).toHaveBeenCalled();
    rerender(<CaseDeleteBlockedDialog target={null} projectId="p1" onClose={onClose} />);
    expect(screen.queryByText(/can’t be deleted yet/)).toBeNull();
  });
});
