// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const add = vi.hoisted(() => vi.fn());
const query = vi.hoisted(() => vi.fn());
const mobile = vi.hoisted(() => ({ value: false }));

vi.mock("convex/react", () => ({ useConvex: () => ({ query }) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mobile.value }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-line-item-writes", () => ({
  useLineItemWrites: () => ({ enabled: true, add, addKit: vi.fn(), remove: vi.fn() }),
}));

import { EquipmentAdd, alreadyHereHint, pushJustAdded, type JustAdded } from "./equipment-add-bar";
import { EquipmentToolbar } from "./equipment-toolbar";

const onOpenDialog = vi.fn();

function toolbar(overrides: Partial<React.ComponentProps<typeof EquipmentToolbar>> = {}) {
  const props: React.ComponentProps<typeof EquipmentToolbar> = {
    view: "list",
    onViewChange: vi.fn(),
    filter: { q: "", filter: "all" },
    onQuery: vi.fn(),
    onFilter: vi.fn(),
    menu: { showCost: false, onToggleCost: vi.fn(), onExpandAll: vi.fn(), onCollapseAll: vi.fn() },
    add: (
      <EquipmentAdd projectId="p1" orgId="o1" showPhoneBar invalidate={vi.fn()} onOpenDialog={onOpenDialog} existingQtyByModel={new Map([["m1", 4]])} />
    ),
    ...overrides,
  };
  render(<EquipmentToolbar {...props} />);
  return props;
}

describe("EquipmentToolbar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mobile.value = false;
    add.mockResolvedValue({ id: "l1", merged: false });
    query.mockReset();
    query.mockResolvedValueOnce([{ id: "m1", name: "Moving head", isActive: true, dailyRate: 120 }]).mockResolvedValue([]);
  });

  it("Find types through to the caller; Filter lists the seven words and picks one", async () => {
    const p = toolbar({ filter: { q: "", filter: "short" } });
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a line" }), { target: { value: "aura" } });
    expect(p.onQuery).toHaveBeenLastCalledWith("aura");
    // the button wears the active filter's name
    const btn = screen.getByRole("button", { name: /Filter: Short/ });
    expect(btn.textContent).toContain("Short");
    await userEvent.click(btn);
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(
      expect.arrayContaining(["All", "Short", "Unpriced", "Sub-hire", "Optional", "Hidden on documents", "Needs review"]),
    );
    await userEvent.click(screen.getByRole("menuitem", { name: "Unpriced" }));
    expect(p.onFilter).toHaveBeenCalledWith("unpriced");
  });

  it("the Client view keeps only the view words (no Find, Filter or Add)", () => {
    toolbar({ view: "client" });
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Filter/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Add/ })).toBeNull();
  });

  it("the list ⋯ carries Expand all, Collapse all and the cost toggle in the mockup's words", async () => {
    const p = toolbar();
    await userEvent.click(screen.getByRole("button", { name: "More equipment actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Expand all" }));
    expect(p.menu.onExpandAll).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "More equipment actions" }));
    expect(await screen.findByRole("menuitem", { name: "Show cost & margin" })).toBeTruthy();
  });

  it("+ Add opens the search popover; the All chip is pressed; Enter adds with a blank price", async () => {
    toolbar();
    await userEvent.click(screen.getByRole("button", { name: /^Add/ }));
    const input = await screen.findByRole("combobox");
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    for (const k of ["Gear", "Kits", "Sub-hire", "Custom", "Sale"]) expect(screen.getByRole("button", { name: k })).toBeTruthy();
    await userEvent.type(input, "mov");
    // the existing quantity on the job shows the combine hint
    const opt = await screen.findByRole("option", { name: /Moving head/ });
    expect(opt.textContent).toContain("already ×4 here → ×5");
    // free text also offers the two kinds that are not in the catalogue
    expect(await screen.findByRole("option", { name: /as a custom line/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /Sub-hire "mov"/ })).toBeTruthy();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add.mock.calls[0][1]).toMatchObject({ type: "EQUIPMENT", modelId: "m1", quantity: 1 });
    expect(add.mock.calls[0][1].unitPrice).toBeUndefined();
  });

  it("A opens the popover when nothing has focus; picking a dialog kind closes it and opens the form", async () => {
    toolbar();
    document.body.insertAdjacentHTML("beforeend", '<div data-shortcut-scope="equipment"></div>');
    fireEvent.keyDown(window, { key: "a" });
    const input = await screen.findByRole("combobox");
    await userEvent.type(input, "gaffer");
    await userEvent.click(await screen.findByRole("option", { name: /as a custom line/ }));
    expect(onOpenDialog).toHaveBeenCalledWith("custom");
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
  });

  it("phone: the sticky red + Add line bar shows while nothing is ticked and is absent once something is", () => {
    mobile.value = true;
    const { unmount } = render(<EquipmentAdd projectId="p1" orgId="o1" showPhoneBar invalidate={vi.fn()} onOpenDialog={onOpenDialog} />);
    expect(screen.getByRole("button", { name: /Add line/ })).toBeTruthy();
    unmount();
    render(<EquipmentAdd projectId="p1" orgId="o1" showPhoneBar={false} invalidate={vi.fn()} onOpenDialog={onOpenDialog} />);
    expect(screen.queryByRole("button", { name: /Add line/ })).toBeNull();
  });

  it("`to <category>` sends the category with the add, and Just added lists the line with a Remove", async () => {
    render(
      <EquipmentAdd
        projectId="p1" orgId="o1" showPhoneBar invalidate={vi.fn()} onOpenDialog={onOpenDialog}
        targets={[{ id: "c1", label: "Lighting" }, { id: "c2", label: "Audio" }]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Add/ }));
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Add to category" }), "c2");
    await userEvent.type(screen.getByPlaceholderText(/Model, kit/), "mov");
    await screen.findByRole("option", { name: /Moving head/ });
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add.mock.calls[0][1]).toMatchObject({ modelId: "m1", categoryId: "c2" });
    expect(await screen.findByRole("button", { name: "Remove Moving head" })).toBeTruthy();
  });

  it("the Templates chip lists the saved templates with no query, and picking one applies it to the chosen category", async () => {
    const onApplyTemplate = vi.fn().mockResolvedValue(undefined);
    const invalidate = vi.fn();
    render(
      <EquipmentAdd
        projectId="p1" orgId="o1" showPhoneBar invalidate={invalidate} onOpenDialog={onOpenDialog}
        targets={[{ id: "c1", label: "Lighting" }]}
        templates={[{ id: "t1", name: "Drum mic pack", itemCount: 2, members: "SM57 ×3, Beta 52A ×1" }]}
        onApplyTemplate={onApplyTemplate}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Add/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Templates" }));
    const opt = await screen.findByRole("option", { name: /Drum mic pack/ });
    expect(opt.textContent).toContain("group of 2 · SM57 ×3, Beta 52A ×1");
    await userEvent.click(opt);
    await waitFor(() => expect(onApplyTemplate).toHaveBeenCalledWith("t1", "Drum mic pack", undefined));
    expect(invalidate).toHaveBeenCalled();
  });

  it("no Templates chip without saved templates", async () => {
    toolbar();
    await userEvent.click(screen.getByRole("button", { name: /^Add/ }));
    await screen.findByRole("combobox");
    expect(screen.queryByRole("button", { name: "Templates" })).toBeNull();
  });

  it("pushJustAdded keeps the last four, newest first, without duplicates", () => {
    let list: JustAdded[] = [];
    for (const n of ["a", "b", "c", "d", "e", "c"]) list = pushJustAdded(list, { lineId: n, title: n });
    expect(list.map((e) => e.lineId)).toEqual(["c", "e", "d", "b"]);
  });

  it("alreadyHereHint names the quantity the server's merge would produce", () => {
    expect(alreadyHereHint(4)).toBe("already ×4 here → ×5");
    expect(alreadyHereHint(undefined)).toBeUndefined();
    expect(alreadyHereHint(0)).toBeUndefined();
  });
});
