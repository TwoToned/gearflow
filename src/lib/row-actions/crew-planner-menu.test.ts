import { describe, expect, it, vi } from "vitest";

import { plannerReportingItems } from "./crew-planner-menu";

describe("plannerReportingItems", () => {
  it("Export this week opens the timesheet CSV for the seven days on screen; Print prints", () => {
    const openCsv = vi.fn();
    const print = vi.fn();
    const items = plannerReportingItems("2026-11-16", { openCsv, print });
    expect(items.map((i) => i.label)).toEqual(["Export this week", "Print"]);
    items[0].onSelect?.();
    expect(openCsv).toHaveBeenCalledWith("/api/crew/timesheet?dateFrom=2026-11-16&dateTo=2026-11-22");
    items[1].onSelect?.();
    expect(print).toHaveBeenCalledTimes(1);
  });
});
