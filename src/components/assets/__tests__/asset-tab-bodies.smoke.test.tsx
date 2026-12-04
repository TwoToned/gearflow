// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const h = vi.hoisted(() => ({ push: vi.fn(), checks: [] as unknown[], activity: [] as unknown[] }));

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: h.push, replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => true }));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org1" } }) }));
vi.mock("@/hooks/use-maintenance-writes", () => ({ useMaintenanceWrites: () => ({ bulkReschedule: vi.fn(), undoBulkEdit: vi.fn() }) }));
vi.mock("@/hooks/use-server-query", () => ({ useServerQuery: () => ({ data: h.checks, isLoading: false }) }));
vi.mock("@/server/check-records", () => ({ getCheckHistory: vi.fn() }));
vi.mock("@/hooks/use-activity-log", () => ({ useEntityActivityLog: () => ({ data: { items: h.activity }, isLoading: false }) }));
vi.mock("@/components/maintenance/record/complete-record-dialog", () => ({ CompleteRecordDialog: () => null }));
vi.mock("@/components/maintenance/maintenance-bulk-dialogs", () => ({ RescheduleDialog: () => null }));

import { AssetChecksTab } from "@/components/assets/asset-checks-tab";
import { AssetHistoryTab } from "@/components/assets/detail/asset-history-tab";
import { AssetMaintenanceTab } from "@/components/assets/detail/asset-maintenance-tab";

const record = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  maintenanceRecord: { id, title: `Service ${id}`, type: "PREVENTATIVE", status, scheduledDate: new Date("2026-11-10"), completedDate: null, incidentType: null, result: null, ...over },
});

const asset = (over: Record<string, unknown> = {}) =>
  ({
    id: "a1", organizationId: "org1",
    maintenanceLinks: [record("m1", "SCHEDULED"), record("m2", "COMPLETED", { result: "PASS" })],
    lineItems: [{ id: "li1", projectId: "p1", status: "RETURNED", checkedOutAt: new Date("2026-11-07T09:00:00Z"), returnedAt: new Date("2026-11-09T09:00:00Z"), project: { id: "p1", name: "Hilton gala", projectNumber: "#2341" } }],
    facts: { jobsTruncated: false },
    ...over,
  }) as never;

describe("asset tab bodies", () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); h.checks = []; h.activity = []; });

  it("Maintenance: words, checkboxes, a row menu with Mark done on an open record only, and a bulk Reschedule", async () => {
    render(<AssetMaintenanceTab asset={asset()} onSchedule={() => {}} onReport={() => {}} />);
    expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Schedule service…" })).toBeTruthy();
    expect(screen.getByText("Service m1")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(screen.queryByText("Service m2")).toBeNull();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Service m1" }));
    expect(await screen.findByText(/1 record selected/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Reschedule 1/ })).toBeTruthy();
  });

  it("Maintenance row menu opens with Open, Mark done… and Reschedule…", async () => {
    render(<AssetMaintenanceTab asset={asset()} />);
    await userEvent.click(screen.getAllByRole("button", { name: /actions|options|more/i })[0]);
    const text = (await screen.findAllByRole("menuitem")).map((i) => i.textContent ?? "");
    expect(text.some((t) => t.includes("Mark done…"))).toBe(true);
    expect(text.some((t) => t.includes("Reschedule…"))).toBe(true);
  });

  it("History: one merged stream with the audit footer", () => {
    h.activity = [{ id: "c1", createdAt: "2026-11-08T10:00:00Z", userName: "Sam Okafor", summary: "moved to Warehouse B" }];
    render(<AssetHistoryTab asset={asset()} />);
    expect(screen.getByText("Hilton gala")).toBeTruthy();
    expect(screen.getByText("Sam Okafor")).toBeTruthy();
    expect(screen.getByText(/2 events · the audit trail, newest first/)).toBeTruthy();
  });

  it("Checks: words and a footer with results and sessions", () => {
    h.checks = [{ id: "r1", result: "PASS", context: "PREP", performedAt: "2026-11-07T16:40:00Z", performedBy: { name: "Sam" }, checkItem: { label: "Lamp strikes" }, value: null, notes: null, photos: [], lineItem: { project: { id: "p1", projectNumber: "#2341", name: "Hilton" } } }];
    render(<AssetChecksTab assetId="a1" />);
    expect(screen.getByRole("button", { name: "Ad hoc" })).toBeTruthy();
    expect(screen.getByText("Lamp strikes")).toBeTruthy();
    expect(screen.getByText("Pass")).toBeTruthy();
    expect(screen.getByText("1 result · 1 session")).toBeTruthy();
  });
});
