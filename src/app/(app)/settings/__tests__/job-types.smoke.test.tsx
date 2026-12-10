// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import JobTypesSettingsPage from "@/app/(app)/settings/job-types/page";
import { resolveJobTypes, type JobType } from "@/lib/project-type-labels";

const h = vi.hoisted(() => ({
  types: undefined as readonly JobType[] | undefined,
  canEdit: true,
  add: vi.fn(),
  undoAdd: vi.fn(),
  update: vi.fn(),
  undoUpdate: vi.fn(),
  announce: vi.fn(),
}));

vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org_1" } }) }));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => h.canEdit }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/use-job-types", () => ({
  useJobTypes: () => h.types,
  useJobTypeWrites: () => ({ add: h.add, undoAdd: h.undoAdd, update: h.update, undoUpdate: h.undoUpdate }),
}));
vi.mock("@/lib/list-write-toast", () => ({ announceListWrite: h.announce }));
vi.mock("@/lib/show-error", () => ({ showError: vi.fn() }));
vi.mock("@/components/ui/motion", () => ({ FadeIn: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

beforeEach(() => {
  h.types = resolveJobTypes([{ key: "TOUR", archived: true }]);
  h.canEdit = true;
  h.add.mockReset().mockResolvedValue({ key: "custom_abc12345678", auditId: "a1" });
  h.update.mockReset().mockResolvedValue({ changed: true, auditId: "a2" });
  h.undoAdd.mockReset().mockResolvedValue(undefined);
  h.undoUpdate.mockReset().mockResolvedValue(undefined);
  h.announce.mockReset();
});
afterEach(cleanup);

async function openMenu(label: string) {
  const trigger = screen.getByRole("button", { name: `Actions for ${label}` });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.click(trigger);
  return screen.findByRole("menu");
}

describe("Settings > Job types", () => {
  it("lists the types in the list, and removed ones under Removed", () => {
    render(<JobTypesSettingsPage />);
    const list = screen.getByRole("list", { name: "Job types" });
    expect(within(list).getByText("Dry hire")).toBeTruthy();
    expect(within(list).queryByText("Tour")).toBeNull();
    expect(within(screen.getByRole("list", { name: "Removed job types" })).getByText("Tour")).toBeTruthy();
  });

  it("adds a type and offers ONE exact Undo from the toast", async () => {
    render(<JobTypesSettingsPage />);
    fireEvent.change(screen.getByLabelText("New job type"), { target: { value: "  Wedding " } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(h.add).toHaveBeenCalledWith("Wedding"));
    expect(h.announce).toHaveBeenCalledTimes(1);
    await h.announce.mock.calls[0][0].performUndo();
    expect(h.undoAdd).toHaveBeenCalledWith("custom_abc12345678", "a1");
  });

  it("a duplicate name says why inline and can't be submitted", () => {
    render(<JobTypesSettingsPage />);
    fireEvent.change(screen.getByLabelText("New job type"), { target: { value: "dry hire" } });
    expect(screen.getByRole("alert").textContent).toMatch(/already a type called Dry hire/);
    expect((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Rename… edits the name in place and saves through the one update", async () => {
    render(<JobTypesSettingsPage />);
    const menu = await openMenu("Wet hire");
    fireEvent.click(within(menu).getByText("Rename…"));
    const input = screen.getByLabelText("Rename Wet hire");
    fireEvent.change(input, { target: { value: "Wet hire + crew" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.update).toHaveBeenCalledWith("WET_HIRE", { label: "Wet hire + crew" }));
    await h.announce.mock.calls[0][0].performUndo();
    expect(h.undoUpdate).toHaveBeenCalledWith("WET_HIRE", "a2");
  });

  it("Remove… confirms first and says jobs keep the type; Restore brings a removed one back", async () => {
    render(<JobTypesSettingsPage />);
    const menu = await openMenu("Festival");
    fireEvent.click(within(menu).getByText("Remove…"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toMatch(/keep it/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(h.update).toHaveBeenCalledWith("FESTIVAL", { archived: true }));

    const restoreMenu = await openMenu("Tour");
    fireEvent.click(within(restoreMenu).getByText("Restore"));
    await waitFor(() => expect(h.update).toHaveBeenCalledWith("TOUR", { archived: false }));
  });

  it("without orgSettings:update there is no Add field and no row menu; while loading, a skeleton", () => {
    h.canEdit = false;
    const { unmount } = render(<JobTypesSettingsPage />);
    expect(screen.queryByLabelText("New job type")).toBeNull();
    expect(screen.queryByRole("button", { name: "Actions for Dry hire" })).toBeNull();
    unmount();
    h.types = undefined;
    render(<JobTypesSettingsPage />);
    expect(screen.queryByRole("list", { name: "Job types" })).toBeNull();
  });
});
