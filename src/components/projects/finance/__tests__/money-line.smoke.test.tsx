// @vitest-environment jsdom
//
// The Finance tab's Ledger layout (2026-12-10): the money line, its ONE next step
// (opening the existing dialog, never a second write), the document list's order,
// and the breakdown folded under `What makes up $X`. Rendered for real, menus and
// dialogs opened by clicking.
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FunctionReference } from "convex/server";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 24);

const state = vi.hoisted(() => ({ invoices: [] as unknown[], mobile: false }));

vi.mock("@/hooks/use-stable-now", () => ({ useStableNow: () => T0 }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => state.mobile }));
vi.mock("@/hooks/use-authed-query", async () => {
  const { getFunctionName } = await import("convex/server");
  return {
    useAuthedQuery: (query: FunctionReference<"query">, args: unknown) => {
      if (args === "skip") return undefined;
      const name = getFunctionName(query);
      if (name === "invoices:listForProject") return state.invoices;
      if (name === "quotes:revisionStateForProject") {
        return { revision: 1, liveRevision: 1, hasAcceptedQuote: true, draftQuoteId: null, liveQuote: { id: "q1", version: 1, status: "ACCEPTED", sentAt: 1, validUntil: null, snapshotId: null } };
      }
      if (name === "quotes:listForProject") {
        return [{ id: "q1", version: 1, effectiveStatus: "ACCEPTED", snapshot: { total: 1100 }, sentAt: T0 - 8 * DAY, acceptedAt: T0 - 6 * DAY }];
      }
      return undefined;
    },
  };
});
vi.mock("@/hooks/use-quote-writes", () => ({ useQuoteWrites: () => ({ newVersion: vi.fn() }) }));
vi.mock("@/hooks/use-invoice-writes", () => ({ useInvoiceWrites: () => ({ create: vi.fn() }) }));
vi.mock("@/components/auth/permission-gate", () => ({ CanDo: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/projects/finance/record-payment-dialog", () => ({
  RecordPaymentDialog: ({ invoiceNumber }: { invoiceNumber: string }) => <div role="dialog">Record payment dialog {invoiceNumber}</div>,
}));
vi.mock("@/components/projects/stale-pricing-banner", () => ({
  StalePricingBanner: ({ quoteOut }: { quoteOut?: number | null }) => <div data-testid="stale">{`quote out: ${quoteOut ?? "none"}`}</div>,
}));
vi.mock("@/components/ui/bulk-bar", () => ({ PinnedAboveBottomNav: ({ children }: { children: React.ReactNode }) => <div data-testid="pinned">{children}</div> }));
vi.mock("@/hooks/use-project-operational-costs", () => ({ useProjectOperationalCosts: () => ({ data: undefined, isLoading: true }) }));
vi.mock("@/components/projects/project-version-context", () => ({ useProjectVersion: () => ({ versions: [], isViewingVersion: false, viewingVersion: null }) }));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "o1" } }) }));
vi.mock("@/components/projects/project-quote-rail", () => ({
  ProjectQuoteRail: ({ inLedger }: { inLedger?: boolean }) => <div data-testid="doc">{`quotes${inLedger ? " (ledger)" : ""}`}</div>,
  ASSIGN_CLIENT_FOR_QUOTES_MESSAGE: "Assign a client",
}));
vi.mock("@/components/projects/finance/project-invoice-ledger", () => ({
  ProjectInvoiceLedger: ({ inLedger }: { inLedger?: boolean }) => <div data-testid="doc">{`invoices${inLedger ? " (ledger)" : ""}`}</div>,
}));

import { MoneyLine } from "@/components/projects/finance/money-line";
import { FinanceBreakdown, FinanceDocuments } from "@/components/projects/finance/finance-tab-parts";

const OVERDUE_DEPOSIT = { id: "i1", kind: "DEPOSIT", status: "ISSUED", total: 1000, amountPaid: 100, paymentStatus: "PARTIALLY_PAID", dueDate: T0 - 3 * DAY, issuedAt: T0 - 10 * DAY };

beforeEach(() => {
  state.invoices = [OVERDUE_DEPOSIT];
  state.mobile = false;
});

describe("MoneyLine", () => {
  it("says the figure once, marks the current step, and names the overdue invoice in red", () => {
    render(<MoneyLine projectId="p1" orgId="o1" clientId={null} total={1100} taxAmount={100} />);
    expect(screen.getByText("Overdue")).toBeTruthy();
    expect(screen.getByText("$900.00").className).toMatch(/\btext-red-text\b/);
    const current = document.querySelector('[aria-current="step"]');
    expect(current?.textContent).toContain("Paid"); // the overdue step, not the first not done
    expect(screen.getByText(/is 3 days overdue: \$900\.00 outstanding\./).className).toMatch(/\btext-red-text\b/);
    // The client holds accepted v1: the stale-pricing notice is told so.
    expect(screen.getByTestId("stale").textContent).toBe("quote out: 1");
  });

  it("offers ONE primary verb; Record payment opens the existing dialog on the oldest unpaid invoice", async () => {
    const user = userEvent.setup();
    render(<MoneyLine projectId="p1" orgId="o1" clientId={null} total={1100} taxAmount={100} />);
    // The $100 left to raise rides as the quieter verb beside it.
    expect(screen.getByRole("button", { name: /Invoice/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    expect(screen.getByRole("dialog").textContent).toContain("Record payment dialog");
  });

  it("pins the next step's verbs above the bottom nav on a phone", () => {
    state.mobile = true;
    render(<MoneyLine projectId="p1" orgId="o1" clientId={null} total={1100} taxAmount={100} />);
    expect(screen.getByTestId("pinned").textContent).toContain("Record payment");
  });

  it("offers no write while a historical version is on screen", () => {
    render(<MoneyLine projectId="p1" orgId="o1" clientId={null} total={1100} taxAmount={100} readOnly />);
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull();
    expect(screen.queryByTestId("stale")).toBeNull();
  });

  it("never prints a margin: that lives in the breakdown, behind the job-cost line", () => {
    const { container } = render(<MoneyLine projectId="p1" orgId="o1" clientId={null} total={1100} taxAmount={100} />);
    expect(container.textContent).not.toMatch(/Margin/);
  });
});

describe("FinanceDocuments", () => {
  it("lists invoices first once there are any, both in their ledger mode", () => {
    render(<FinanceDocuments projectId="p1" projectNumber="1" clientId="c1" projectStatus="CONFIRMED" subtotal={1000} taxAmount={100} total={1100} />);
    expect(screen.getByRole("heading", { name: "Documents" })).toBeTruthy();
    expect(screen.getAllByTestId("doc").map((d) => d.textContent)).toEqual(["invoices (ledger)", "quotes (ledger)"]);
  });

  it("leads with the quote while nothing is invoiced", () => {
    state.invoices = [];
    render(<FinanceDocuments projectId="p1" projectNumber="1" clientId="c1" projectStatus="QUOTED" subtotal={1000} taxAmount={100} total={1100} />);
    expect(screen.getAllByTestId("doc").map((d) => d.textContent)).toEqual(["quotes (ledger)", "invoices (ledger)"]);
  });
});

describe("FinanceBreakdown", () => {
  it("is closed by default and opens to its columns", async () => {
    const user = userEvent.setup();
    render(
      <FinanceBreakdown total={1100} taxAmount={100}>
        <p>Columns</p>
      </FinanceBreakdown>,
    );
    const details = document.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(screen.getByText("$1,000.00 + GST $100.00")).toBeTruthy();
    await user.click(screen.getByText("What makes up $1,100.00"));
    expect(details.open).toBe(true);
  });
});
