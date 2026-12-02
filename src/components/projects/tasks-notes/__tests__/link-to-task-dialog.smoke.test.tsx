// @vitest-environment jsdom
//
// `Link a file or line…` from the task side: the dialog is OPENED for real, lists this job's files and
// equipment lines, shows what the task already points at as `Linked` (not offered again), and a pick goes
// through the ONE link write (`useTaskLinkActions().link`).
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

const link = vi.fn(async () => {});
vi.mock("@/hooks/use-task-links", () => ({
  useTaskLinkActions: () => ({ link }),
  useTaskLinks: () => ({ byTask: new Map([["t1", [{ id: "l1", taskId: "t1", taskTitle: "Book truck", kind: "file", linkedId: "f2", label: "Site map.pdf" }]]]) }),
}));
vi.mock("@/hooks/use-authed-query", () => ({
  useAuthedQuery: () => ({
    files: [
      { id: "f1", fileId: "x1", type: "OTHER", displayName: "Rigging plan.pdf", file: { fileName: "rigging.pdf" } },
      { id: "f2", fileId: "x2", type: "SITE_MAP", displayName: "Site map.pdf", file: { fileName: "map.pdf" } },
    ],
  }),
}));
vi.mock("@/hooks/use-projects", () => ({ useProjectServices: () => [{ id: "sv1", title: "Truck, Thu am" }] }));
vi.mock("@/hooks/use-packing-tab", () => ({
  usePackingTab: () => ({ isLoading: false, lines: [{ item: { id: "li1", description: "Moving head", quantity: 4 }, categoryName: "Lighting" }] }),
}));

import { LinkToTaskDialog } from "@/components/projects/tasks-notes/link-to-task-dialog";

describe("LinkToTaskDialog", () => {
  it("lists files and equipment lines, marks what is already linked, and a pick calls the one link write", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<LinkToTaskDialog projectId="p1" orgId="org1" task={{ id: "t1", title: "Book truck" }} onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: "Link a file, service or line" })).toBeTruthy();
    expect((screen.getByRole("button", { name: /Site map\.pdf/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Linked")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Moving head" }));
    expect(link).toHaveBeenCalledWith({ id: "t1", title: "Book truck" }, { kind: "lineItem", id: "li1", label: "Moving head" });
    expect(onClose).toHaveBeenCalled();
  });

  it("offers this job's services and links one as the service kind", async () => {
    const user = userEvent.setup();
    render(<LinkToTaskDialog projectId="p1" orgId="org1" task={{ id: "t1", title: "Book truck" }} onClose={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Truck, Thu am" }));
    expect(link).toHaveBeenLastCalledWith({ id: "t1", title: "Book truck" }, { kind: "service", id: "sv1", label: "Truck, Thu am" });
  });
});
