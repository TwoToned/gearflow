// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/xero-payment-sync", () => ({ syncXeroPaymentsNow: vi.fn() }));
vi.mock("@/components/auth/permission-gate", () => ({ CanDo: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import { XeroSyncDialog } from "../xero-sync-dialog";

const wrap = (ui: React.ReactElement) => render(ui);

describe("XeroSyncDialog", () => {
  it("renders open with the counts, a floor word when cut, Check payments now and the settings link", () => {
    wrap(<XeroSyncDialog open onOpenChange={() => {}} tenantName="Two Toned" counts={{ synced: 5, toPush: 2, failed: 1 }} approx />);
    expect(screen.getByText("Two Toned")).toBeTruthy();
    expect(screen.getByText(/at least 5 invoices synced · 2 to push · 1 failed/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Check payments now" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Xero settings" }).getAttribute("href")).toBe("/settings/xero");
  });
});
