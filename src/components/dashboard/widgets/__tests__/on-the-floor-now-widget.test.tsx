// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const m = vi.hoisted(() => ({ stats: undefined as { overdueReturns: number } | undefined }));
vi.mock("@/hooks/use-native-dashboard", () => ({
  useNativeFloorJobs: () => ({ items: [], total: 0, page: 1, pageSize: 4, totalPages: 1 }),
  useNativeDashboardStats: () => ({ data: m.stats, isLoading: false }),
}));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => true }));

import { OnTheFloorNowWidget } from "../on-the-floor-now-widget";

describe("OnTheFloorNowWidget empty state", () => {
  it("never says nothing is out while gear is still out past its job's end (a closed job is in no Out row)", () => {
    m.stats = { overdueReturns: 57 };
    render(<OnTheFloorNowWidget orgId="org1" />);
    expect(screen.queryByText(/Nothing out right now/)).toBeNull();
    expect(screen.getByText(/57 items are still/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Overdue returns/ }).getAttribute("href")).toBe("/projects?overdue=1");
  });

  it("with nothing out at all, the calm line", () => {
    m.stats = { overdueReturns: 0 };
    render(<OnTheFloorNowWidget orgId="org1" />);
    expect(screen.getByText("Nothing out right now.")).toBeTruthy();
  });
});
