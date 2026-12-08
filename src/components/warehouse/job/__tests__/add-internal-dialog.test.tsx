// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AddInternalDialog } from "@/components/warehouse/job/add-internal-dialog";
import type { InternalPick } from "@/components/warehouse/job/use-add-internal";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

const hits: InternalPick[] = [
  { id: "m1", kind: "model", name: "SM58", subtitle: "Shure" },
  { id: "k1", kind: "kit", name: "Foh rack", subtitle: "K-1" },
];
const categories = [{ id: "c1", name: "Backline (internal)" }, { id: "c2", name: "Spares (internal)" }];

function setup(over: Partial<React.ComponentProps<typeof AddInternalDialog>> = {}) {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  render(
    <AddInternalDialog
      open onOpenChange={() => {}} categories={categories} search={async () => hits} pending={false} onSubmit={onSubmit} {...over}
    />,
  );
  return onSubmit;
}

describe("AddInternalDialog", () => {
  it("renders with the not-billed copy", () => {
    setup();
    expect(screen.getByText(/Internal gear \(not billed\)/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Add Internal gear" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("submits the picked model with the quantity", async () => {
    const onSubmit = setup();
    await userEvent.click(await screen.findByRole("button", { name: /SM58/ }));
    const qty = screen.getByLabelText("Quantity");
    await userEvent.clear(qty);
    await userEvent.type(qty, "3");
    await userEvent.click(screen.getByRole("button", { name: "Add Internal gear" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ quantity: 3, modelId: "m1" }));
  });

  it("a kit is quantity 1", async () => {
    const onSubmit = setup();
    await userEvent.click(await screen.findByRole("button", { name: /Foh rack/ }));
    await userEvent.click(screen.getByRole("button", { name: "Add Internal gear" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ quantity: 1, kitId: "k1" }));
  });

  it("a custom item sends its description", async () => {
    const onSubmit = setup();
    await userEvent.click(screen.getByRole("button", { name: "Custom item" }));
    await userEvent.type(screen.getByLabelText("Description"), "Gaffer tape");
    await userEvent.click(screen.getByRole("button", { name: "Add Internal gear" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ quantity: 1, description: "Gaffer tape" }));
  });

  it("the section select lists only the Internal categories it was given, and sends the chosen one", async () => {
    const onSubmit = setup();
    const select = screen.getByLabelText("Section") as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toEqual(["Backline (internal) (default)", "Spares (internal)"]);
    await userEvent.selectOptions(select, "c2");
    await userEvent.click(await screen.findByRole("button", { name: /SM58/ }));
    await userEvent.click(screen.getByRole("button", { name: "Add Internal gear" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ quantity: 1, modelId: "m1", categoryId: "c2" }));
  });

  it("no Internal category on the job: no select (the server places it)", () => {
    setup({ categories: [] });
    expect(screen.queryByLabelText("Section")).toBeNull();
  });
});
