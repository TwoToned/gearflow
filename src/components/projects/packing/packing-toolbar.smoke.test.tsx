// @vitest-environment jsdom
// §7b.2: Category / Status are bare filter WORDS that read their value and open a menu (opened for
// real here, per the overlay-smoke rule), and `Clear` appears only once something is filtered.
import React from "react";
import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PackingToolbar } from "./packing-toolbar";
import { NO_PACKING_FILTERS } from "@/lib/packing-tab";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

const tabMenu = { items: [] };

describe("PackingToolbar", () => {
  it("the Category word opens a menu, and picking sets the filter; the word then reads its value", async () => {
    const user = userEvent.setup();
    const onFilters = vi.fn();
    const { rerender } = render(<PackingToolbar filters={NO_PACKING_FILTERS} onFilters={onFilters} categories={["Lighting", "Video"]} tabMenu={tabMenu} />);
    expect(screen.getByRole("button", { name: "Category" }).textContent).toBe("Category ▾");
    await user.click(screen.getByRole("button", { name: "Category" }));
    await user.click(await screen.findByRole("menuitem", { name: "Lighting" }));
    expect(onFilters).toHaveBeenCalledWith({ ...NO_PACKING_FILTERS, category: "Lighting" });
    rerender(<PackingToolbar filters={{ ...NO_PACKING_FILTERS, category: "Lighting" }} onFilters={onFilters} categories={["Lighting"]} tabMenu={tabMenu} />);
    expect(screen.getByRole("button", { name: "Category" }).textContent).toBe("Category: Lighting ▾");
    expect(screen.getByRole("button", { name: "Clear" })).toBeTruthy();
  });

  it("the Status word offers Any status / Planned / Packed / Unplanned", async () => {
    const user = userEvent.setup();
    const onFilters = vi.fn();
    render(<PackingToolbar filters={NO_PACKING_FILTERS} onFilters={onFilters} categories={[]} tabMenu={tabMenu} />);
    await user.click(screen.getByRole("button", { name: "Status" }));
    expect((await screen.findAllByRole("menuitem")).map((i) => i.textContent)).toEqual(["Any status", "Planned", "Packed", "Unplanned"]);
    await user.click(screen.getByRole("menuitem", { name: "Packed" }));
    expect(onFilters).toHaveBeenCalledWith({ ...NO_PACKING_FILTERS, status: "packed" });
  });
});
