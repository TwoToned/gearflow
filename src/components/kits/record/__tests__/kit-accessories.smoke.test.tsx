// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const h = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  mutations: {} as Record<string, ReturnType<typeof vi.fn>>,
  toasts: [] as Array<{ title: string; opts?: { description?: string; action?: { label: string; onClick: () => void } } }>,
}));

vi.mock("convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  return {
    useConvex: () => ({ query: vi.fn(async () => []) }),
    useConvexAuth: () => ({ isAuthenticated: true }),
    useMutation: (ref: Parameters<typeof getFunctionName>[0]) => (h.mutations[getFunctionName(ref)] ??= vi.fn()),
  };
});
vi.mock("@/lib/auth-client", () => ({
  useActiveOrganization: () => ({ data: { id: "org1" } }),
  useSession: () => ({ data: { user: { id: "u1", name: "Pat" } } }),
}));
vi.mock("@/hooks/use-authed-query", async () => {
  const { getFunctionName } = await import("convex/server");
  return { useAuthedQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : getFunctionName(ref) === "kitAccessories:listByKit" ? h.rows : []) };
});
vi.mock("@/hooks/use-server-query", () => ({ useServerQuery: () => ({ data: [], isLoading: false }) }));
vi.mock("sonner", () => {
  const record = (title: string, opts?: unknown) => void h.toasts.push({ title, opts: opts as never });
  return { toast: Object.assign(record, { success: record, error: record }) };
});

import { KitAccessories } from "../kit-accessories";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});
beforeEach(() => {
  h.rows = [{ id: "a1", kitId: "k1", name: "Gaffer tape", quantity: 2, inclusion: "OPTIONAL" }];
  h.mutations = {};
  h.toasts = [];
});
afterEach(cleanup);

describe("KitAccessories", () => {
  it("lists the rows with their Default/Optional word", () => {
    render(<KitAccessories kitId="k1" orgId="org1" canEdit />);
    expect(screen.getByText("Gaffer tape")).toBeTruthy();
    expect(screen.getByText("optional")).toBeTruthy();
  });

  it("edit controls are ABSENT without kit:update", () => {
    render(<KitAccessories kitId="k1" orgId="org1" canEdit={false} />);
    expect(screen.getByText("Gaffer tape")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Edit Gaffer tape/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove Gaffer tape/ })).toBeNull();
  });

  it("opens Add, picks a typed name and Optional, submits, and the toast's Undo is ids-only", async () => {
    const user = userEvent.setup();
    const add = vi.fn(async (_a: Record<string, unknown>) => ({ id: "n1", auditId: "audit1" }));
    h.mutations["kitAccessoriesWrites:addNative"] = add;
    const undo = vi.fn(async (_a: Record<string, unknown>) => ({ id: "n1" }));
    h.mutations["kitAccessoriesWrites:undoNative"] = undo;
    render(<KitAccessories kitId="k1" orgId="org1" canEdit />);

    fireEvent.click(screen.getByRole("button", { name: /Add/ }));
    expect(screen.getByRole("dialog", { name: "Add accessory" })).toBeTruthy();

    await user.click(screen.getByRole("combobox", { name: "Accessory is" }));
    await user.click(await screen.findByRole("option", { name: /Typed name/ }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Power cable" } });
    await user.click(screen.getByRole("combobox", { name: "Inclusion" }));
    await user.click(await screen.findByRole("option", { name: /Optional/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(add).toHaveBeenCalled());
    expect(add.mock.calls[0][0]).toMatchObject({ orgId: "org1", kitId: "k1", name: "Power cable", quantity: 1, inclusion: "OPTIONAL" });
    await waitFor(() => expect(h.toasts.some((t) => t.title === "Accessory added")).toBe(true));
    const toast = h.toasts.find((t) => t.title === "Accessory added")!;
    expect(toast.opts?.action?.label).toBe("Undo");
    toast.opts!.action!.onClick();
    await waitFor(() => expect(undo).toHaveBeenCalledTimes(1));
    expect(Object.keys(undo.mock.calls[0][0]).sort()).toEqual(["actor", "auditId", "now", "orgId"]);
    expect(undo.mock.calls[0][0]).toMatchObject({ auditId: "audit1" });
  });

  it("shows the server's refusal and adds no Undo toast", async () => {
    const user = userEvent.setup();
    h.mutations["kitAccessoriesWrites:addNative"] = vi.fn(async () => { throw new Error("A kit can have at most 200 accessories."); });
    render(<KitAccessories kitId="k1" orgId="org1" canEdit />);
    fireEvent.click(screen.getByRole("button", { name: /Add/ }));
    await user.click(screen.getByRole("combobox", { name: "Accessory is" }));
    await user.click(await screen.findByRole("option", { name: /Typed name/ }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Clamp" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(h.toasts.some((t) => /at most 200/.test(t.opts?.description ?? ""))).toBe(true));
    expect(h.toasts.some((t) => t.title === "Accessory added")).toBe(false);
  });

  it("remove announces with Undo calling undoNative", async () => {
    h.mutations["kitAccessoriesWrites:removeNative"] = vi.fn(async () => ({ id: "a1", auditId: "audit2" }));
    const undo = vi.fn(async (_a: Record<string, unknown>) => ({ id: "a1" }));
    h.mutations["kitAccessoriesWrites:undoNative"] = undo;
    render(<KitAccessories kitId="k1" orgId="org1" canEdit />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Gaffer tape" }));
    await waitFor(() => expect(h.toasts.some((t) => t.title === "Accessory removed")).toBe(true));
    h.toasts.find((t) => t.title === "Accessory removed")!.opts!.action!.onClick();
    await waitFor(() => expect(undo).toHaveBeenCalledWith(expect.objectContaining({ auditId: "audit2" })));
  });

  it("an Edit the server refuses keeps the dialog open and shows no Undo toast", async () => {
    h.mutations["kitAccessoriesWrites:updateNative"] = vi.fn(async () => { throw new Error("Quantity is too high."); });
    render(<KitAccessories kitId="k1" orgId="org1" canEdit />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Gaffer tape" }));
    fireEvent.change(screen.getByLabelText("Quantity per asset"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.toasts.some((t) => /too high/.test(t.opts?.description ?? ""))).toBe(true));
    expect(screen.getByRole("dialog", { name: /Edit Gaffer tape/ })).toBeTruthy();
    expect(h.toasts.some((t) => t.title === "Accessory updated" || t.opts?.action?.label === "Undo")).toBe(false);
  });

  it("a bad quantity is refused through the toast, not thrown", async () => {
    const user = userEvent.setup();
    const add = vi.fn();
    h.mutations["kitAccessoriesWrites:addNative"] = add;
    render(<KitAccessories kitId="k1" orgId="org1" canEdit />);
    fireEvent.click(screen.getByRole("button", { name: /Add/ }));
    await user.click(screen.getByRole("combobox", { name: "Accessory is" }));
    await user.click(await screen.findByRole("option", { name: /Typed name/ }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Clamp" } });
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(h.toasts.some((t) => t.title === "Could not add the accessory")).toBe(true));
    expect(add).not.toHaveBeenCalled();
  });
});
