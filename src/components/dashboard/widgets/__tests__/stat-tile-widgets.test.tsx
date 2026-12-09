// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const stats = { value: undefined as Record<string, unknown> | undefined };
vi.mock("@/hooks/use-native-dashboard", () => ({
  useNativeDashboardStats: () => ({ data: stats.value, isLoading: stats.value === undefined }),
}));
vi.mock("@/components/dashboard/widget-chrome", () => ({ useWidgetEditMode: () => false }));

import { StatGearDeployedWidget, StatOverdueReturnsWidget } from "../stat-tile-widgets";

afterEach(cleanup);

describe("Home stat tiles", () => {
  it("say nothing about the gear while the stats load: no 'all back', no '0% of 0 out'", () => {
    stats.value = undefined;
    render(<><StatOverdueReturnsWidget orgId="o1" /><StatGearDeployedWidget orgId="o1" /></>);
    expect(screen.queryByText("all back")).toBeNull();
    expect(screen.queryByText(/% of .* out/)).toBeNull();
    expect(screen.getByRole("link", { name: /^Overdue returns: .*\. Opens/ }).getAttribute("aria-label")).not.toMatch(/all back/);
  });

  it("print the words once the stats arrive", () => {
    stats.value = { overdueReturnJobs: 4, overdueReturns: 66, overdueClosedJobs: 4, checkedOutAssets: 53, totalAssets: 320, assetRows: 147 };
    render(<><StatOverdueReturnsWidget orgId="o1" /><StatGearDeployedWidget orgId="o1" /></>);
    expect(screen.getByText("66 items to chase · 4 on closed jobs")).toBeTruthy();
    // Rows, the Assets page's figure: `of 147`, never the 320 units.
    expect(screen.getByText("36% of 147 out")).toBeTruthy();
  });
});
