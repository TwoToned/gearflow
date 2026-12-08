// @vitest-environment jsdom
import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { EquipmentFooter, breakdownOf } from "./equipment-footer";
import type { BucketSummary } from "./equipment-summary";

const summary = (over: Partial<BucketSummary> = {}): BucketSummary => ({
  lines: 12,
  shortUnits: 3,
  shortLines: 2,
  shortHard: true,
  unpriced: 1,
  internal: 0,
  amount: 5000,
  subHireCharge: null,
  subHireCost: null,
  ...over,
});

describe("breakdownOf", () => {
  it("comes only from the stored anchors: total = subtotal - discount; services = what is left over", () => {
    const out = breakdownOf({ subtotal: 6000, discountAmount: 500, equipmentRevenue: 4800, saleRevenue: 200, subHireCostTotal: 900 }, 1200);
    expect(out.total).toBe(5500);
    expect(out.lines.map((l) => [l.label, l.amount])).toEqual([
      ["Gear and kits", 4800],
      ["Sub-hire charged on", 1200],
      ["Sales", 200],
      ["Services", 1000],
      ["Discounts", -500],
      ["Total", 5500],
      ["Sub-hire cost of confirmed orders", 900],
    ]);
  });

  it("no anchors (a non-live version) means no total, and a missing cost is absent, never $0", () => {
    expect(breakdownOf(null, null)).toEqual({ total: null, lines: [] });
    const out = breakdownOf({ subtotal: 100, equipmentRevenue: 100 }, null);
    expect(out.lines.map((l) => l.label)).toEqual(["Gear and kits", "Total"]);
  });
});

describe("EquipmentFooter", () => {
  it("prints the counts left and `Total $ ex GST` right; Breakdown opens the dialog", async () => {
    render(
      <EquipmentFooter
        summary={summary({ subHireCharge: 400, subHireCost: 260 })}
        anchors={{ subtotal: 5000, discountAmount: 0, equipmentRevenue: 5000 }}
      />,
    );
    const foot = screen.getByTestId("equipment-footer");
    expect(foot.textContent).toContain("12 lines");
    expect(foot.textContent).toContain("2 short");
    expect(foot.textContent).toContain("1 unpriced");
    expect(foot.textContent).toContain("sub-hire $400");
    expect(foot.textContent).toContain("35% margin");
    expect(foot.textContent).toMatch(/Total\s*\$5,000\s*ex GST/);
    await userEvent.click(screen.getByRole("button", { name: "Breakdown" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Gear and kits")).toBeTruthy();
    expect(within(dialog).getByText("Total")).toBeTruthy();
  });

  it("no margin when the cost was not sent; no total or Breakdown without anchors", () => {
    render(<EquipmentFooter summary={summary({ subHireCharge: 400, subHireCost: null, shortLines: 0, unpriced: 0 })} anchors={null} />);
    const foot = screen.getByTestId("equipment-footer");
    expect(foot.textContent).toContain("sub-hire $400");
    expect(foot.textContent).not.toContain("margin");
    expect(foot.textContent).not.toContain("short");
    expect(screen.queryByRole("button", { name: "Breakdown" })).toBeNull();
  });
});
