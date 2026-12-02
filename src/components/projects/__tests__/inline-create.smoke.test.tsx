// @vitest-environment jsdom
//
// The wizard's inline New client / New location panels: rendered OPEN. They reuse the People create writes;
// the toast's Undo is the exact reverse and clears the field again.
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const clientCreate = vi.hoisted(() => vi.fn());
const locCreate = vi.hoisted(() => vi.fn());
const locUndo = vi.hoisted(() => vi.fn());
const undoCreateM = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: toastSuccess, error: vi.fn() }) }));
vi.mock("convex/react", () => ({ useMutation: () => undoCreateM }));
vi.mock("@/lib/auth-client", () => ({
  useActiveOrganization: () => ({ data: { id: "org1" } }),
  useSession: () => ({ data: { user: { id: "u1", name: "Alice" } } }),
}));
vi.mock("@/hooks/use-native-client-writes", () => ({ useClientWrites: () => ({ create: clientCreate }) }));
vi.mock("@/hooks/use-location-writes", () => ({ useLocationWrites: () => ({ create: locCreate, undoCreate: locUndo }) }));

import { InlineNewClient, InlineNewLocation } from "../inline-create";

describe("wizard inline create (smoke)", () => {
  it("New client: Create needs a name, writes via the People create, fills the field, and its Undo clears it", async () => {
    clientCreate.mockResolvedValue({ id: "c1", auditId: "a1" });
    undoCreateM.mockResolvedValue(undefined);
    const onCreated = vi.fn();
    const onUndone = vi.fn();
    const user = userEvent.setup();
    render(<InlineNewClient onCreated={onCreated} onUndone={onUndone} onCancel={vi.fn()} />);

    const go = screen.getByRole("button", { name: "Create client" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    await user.type(screen.getByPlaceholderText("e.g. Acme Productions"), "Acme");
    await user.type(screen.getByPlaceholderText("email@example.com"), "a@b.co");
    await user.click(go);

    expect(clientCreate).toHaveBeenCalledWith({ name: "Acme", type: "COMPANY", contactName: undefined, contactEmail: "a@b.co" });
    expect(onCreated).toHaveBeenCalledWith("c1");
    const action = (toastSuccess.mock.calls[0][1] as { action: { label: string; onClick: () => void } }).action;
    expect(action.label).toBe("Undo");
    action.onClick();
    await waitFor(() => expect(onUndone).toHaveBeenCalledWith("c1"));
    expect(undoCreateM).toHaveBeenCalledWith(expect.objectContaining({ kind: "client", id: "c1", forwardAuditId: "a1" }));
  });

  it("New location: name only, a venue, with the Locations create Undo; Cancel closes without writing", async () => {
    locCreate.mockResolvedValue({ id: "l1", auditId: "a2" });
    locUndo.mockResolvedValue({ id: "l1" });
    toastSuccess.mockClear();
    const onCreated = vi.fn();
    const onUndone = vi.fn();
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(<InlineNewLocation onCreated={onCreated} onUndone={onUndone} onCancel={onCancel} />);

    await user.type(screen.getByPlaceholderText(/Town Hall/), "Main Hall");
    await user.click(screen.getByRole("button", { name: "Create location" }));
    expect(locCreate).toHaveBeenCalledWith({ name: "Main Hall", type: "VENUE", parentId: null });
    expect(onCreated).toHaveBeenCalledWith("l1");
    (toastSuccess.mock.calls[0][1] as { action: { onClick: () => void } }).action.onClick();
    await waitFor(() => expect(onUndone).toHaveBeenCalledWith("l1"));
    expect(locUndo).toHaveBeenCalledWith("l1", "a2");

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });
});
