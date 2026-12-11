// @vitest-environment jsdom
//
// The job Overview, approved direction A ("Verdict and one next step"): the Now card, `Before the gear leaves`,
// When · Where · Who · Money, Recent folded. Rendered with real rules and real derivations (`jobNow`,
// `readinessVerdict`, `deriveInvoicingState`); only the reads and the heavy dialogs are stubbed. Every verb that
// opens something is CLICKED, not just rendered (CLAUDE.md).
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen, cleanup, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => "/projects/p1",
  useSearchParams: () => new URLSearchParams("tab=overview"),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
      {children}
    </a>
  ),
}));
const denied = new Set<string>();
vi.mock("@/components/auth/permission-gate", () => ({
  CanDo: ({ resource, action, children }: { resource: string; action: string; children: React.ReactNode }) =>
    denied.has(`${resource}:${action}`) ? null : <>{children}</>,
}));

const NOW = Date.UTC(2026, 10, 9);
let reads: Record<string, unknown> = {};
const queryCalls: string[] = [];
vi.mock("@/hooks/use-authed-query", () => ({
  useAuthedQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(ref);
    queryCalls.push(name);
    return args === "skip" ? undefined : reads[name];
  },
}));
const conflictsQuery = vi.fn(async () => [] as unknown[]);
// ONE client object, as the real `useConvex()` returns: a fresh object per render would re-run the one-shot effect.
const convexClient = { query: conflictsQuery };
vi.mock("convex/react", async () => {
  const actual = await vi.importActual<typeof import("convex/react")>("convex/react");
  return { ...actual, useConvex: () => convexClient, useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }) };
});
let canSeeActivity = true;
vi.mock("@/hooks/use-nav-items", () => ({
  useNavItems: () => ({ byKey: (k: string) => (k === "activity" && canSeeActivity ? { key: "activity" } : undefined) }),
}));
vi.mock("@/hooks/use-stable-now", () => ({ useStableNow: () => NOW }));
const createInvoice = vi.fn(async () => {});
vi.mock("@/hooks/use-invoice-writes", () => ({ useInvoiceWrites: () => ({ create: createInvoice }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const newVersion = vi.fn(async () => ({ id: "q4", version: 4 }));
vi.mock("@/hooks/use-quote-writes", () => ({ useQuoteWrites: () => ({ newVersion }) }));
vi.mock("@/hooks/use-server-mutation", () => ({
  useServerMutation: (o: { mutationFn: (v: unknown) => Promise<unknown> }) => ({ mutate: (v: unknown) => void o.mutationFn(v), isPending: false }),
}));

// Heavy dialogs have their own tests; stubs prove they open.
const { stub } = vi.hoisted(() => ({
  stub:
    (id: string) =>
    ({ open }: { open: boolean }) =>
      open ? React.createElement("div", { "data-testid": id }) : null,
}));
vi.mock("@/components/projects/finance/send-quote-dialog", () => ({ SendQuoteDialog: stub("send-quote") }));
vi.mock("@/components/projects/finance/accept-quote-dialog", () => ({ AcceptQuoteDialog: stub("accept-quote") }));
vi.mock("@/components/projects/finance/create-partial-invoice-dialog", () => ({ CreatePartialInvoiceDialog: stub("partial-invoice") }));
vi.mock("@/components/projects/finance/record-payment-dialog", () => ({ RecordPaymentDialog: stub("record-payment") }));

import { OverviewTab, type OverviewTabProject } from "@/components/projects/overview/overview-tab";


const crew = (over: Record<string, unknown> = {}) => ({
  unconfirmedCount: 2, activeCount: 5, servicesMissingCrew: [], crewShortfall: 0, unconfirmedServices: [], activeServiceCount: 0, ...over,
});
function readiness(over: Record<string, unknown> = {}) {
  return {
    hasWindow: true,
    window: { start: NOW, end: NOW + 2 * 86_400_000 },
    gear: { hard: [], pencilled: [], hardQty: 0, pencilledQty: 0 },
    crew: crew(),
    pricing: { unpriced: [{ id: "l1", label: "Truss bracket", kind: "LINE" }], unpricedCount: 1 },
    packing: { totalCount: 4, notPlannedCount: 1 },
    incidents: { openCount: 1, truncated: false },
    ...over,
  };
}
const ALL_CLEAR = {
  "projectReadiness:forProject": readiness({ crew: crew({ unconfirmedCount: 0 }), pricing: { unpriced: [], unpricedCount: 0 }, packing: { totalCount: 0, notPlannedCount: 0 }, incidents: { openCount: 0, truncated: false } }),
  "collaboration:getProjectBlockingSummary": { count: 0 },
};

const SENT_QUOTE = { id: "q3", version: 3, status: "SENT", sentAt: NOW - 86_400_000, validUntil: NOW + 20 * 86_400_000, snapshotId: null };
const ISSUED = { id: "i1", kind: "DEPOSIT", status: "ISSUED", invoiceNumber: "INV-0041", total: 5000, amountPaid: 0, issuedAt: NOW - 86_400_000 };

function setReads(over: Record<string, unknown> = {}) {
  reads = {
    "projectReadiness:forProject": readiness(),
    "collaboration:getProjectBlockingSummary": { count: 1 },
    "quotes:revisionStateForProject": { revision: 3, liveQuote: SENT_QUOTE },
    "quotes:listForProject": [{ id: "q3", snapshot: { total: 23880 }, pdfFileId: "f1" }],
    "invoices:listForProject": [ISSUED],
    "clients:getById": { name: "Hilton", profileDepositPercent: 25 },
    "activityLog:recentForProject": { items: [{ id: "a1", userName: "Mel", summary: "recorded a payment", createdAt: Date.now() - 3_600_000 }] },
    ...over,
  };
}

const PROJECT: OverviewTabProject = {
  projectNumber: "#2341",
  status: "CONFIRMED",
  clientId: "c1",
  client: { id: "c1", name: "Hilton" },
  total: 23880,
  subtotal: 21709,
  taxAmount: 2171,
  rentalStartDate: "2026-11-12T00:00:00",
  rentalEndDate: "2026-11-14T00:00:00",
  location: { name: "Hilton Sydney · Grand Ballroom", address: "488 George St", latitude: -33.8, longitude: 151.2 },
  siteContactName: "Priya Shah",
  siteContactPhone: "0412 555 019",
  projectManagers: [{ userId: "u1", user: { id: "u1", name: "Jayden Cole", email: "j@x", image: null } }],
};

function setup(over: Partial<OverviewTabProject> = {}, isTemplate = false) {
  const onOpenTab = vi.fn();
  const onOpenDiscussion = vi.fn();
  const onNowPrimaryShown = vi.fn();
  const view = render(
    <OverviewTab
      projectId="p1"
      orgId="org1"
      project={{ ...PROJECT, ...over }}
      isTemplate={isTemplate}
      onOpenTab={onOpenTab}
      onOpenDiscussion={onOpenDiscussion}
      onNowPrimaryShown={onNowPrimaryShown}
    />,
  );
  return { onOpenTab, onOpenDiscussion, onNowPrimaryShown, unmount: view.unmount };
}

const nowCard = () => screen.getByRole("region", { name: "Where this job is" });
const readinessCard = () => screen.getByRole("region", { name: "Readiness" });
const facts = () => screen.getByLabelText("When, where and who");

beforeEach(() => {
  cleanup();
  push.mockReset();
  createInvoice.mockClear();
  queryCalls.length = 0;
  conflictsQuery.mockClear();
  canSeeActivity = true;
  denied.clear();
  setReads();
});

describe("Overview › Now", () => {
  it("a sent quote: waiting on the client, the frozen amount to the cent, Mark accepted and Copy a chase (the mockup)", async () => {
    const user = userEvent.setup();
    // userEvent installs its own clipboard; spy on that one.
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    setup({ status: "QUOTED" });
    const card = nowCard();
    expect(within(card).getByRole("heading", { name: "Waiting on Hilton to accept the quote" })).toBeTruthy();
    expect(card.textContent).toMatch(/v3 · \$23,880\.00 incl\. GST · sent \S+ \S+ · valid until \S+ \S+/);
    await user.click(within(card).getByRole("button", { name: "Mark accepted" }));
    expect(screen.getByTestId("accept-quote")).toBeTruthy();
    await user.click(within(card).getByRole("button", { name: "Copy a chase" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Total: $23,880.00"));
  });

  it("prints a sent $1,240.50 to the cent, never rounded", () => {
    setReads({ "quotes:listForProject": [{ id: "q3", snapshot: { total: 1240.5 } }] });
    setup({ status: "QUOTED" });
    expect(nowCard().textContent).toContain("$1,240.50 incl. GST");
  });

  it("a never-sent quote offers Send quote; no client says what to fix", async () => {
    const user = userEvent.setup();
    setReads({ "quotes:revisionStateForProject": { revision: 1, liveQuote: null, draftQuoteId: "q1" }, "quotes:listForProject": [] });
    setup({ status: "QUOTING" });
    expect(nowCard().textContent).toContain("v1 · $23,880.00 incl. GST · not sent yet");
    await user.click(within(nowCard()).getByRole("button", { name: "Send quote" }));
    expect(screen.getByTestId("send-quote")).toBeTruthy();
    cleanup();
    setup({ status: "QUOTING", clientId: null, client: null });
    expect(within(nowCard()).getByRole("heading", { name: "Add a client to quote this job" })).toBeTruthy();
  });

  it("awaiting payment: waiting on the client to pay, in the derivation's words; Record payment opens", async () => {
    const user = userEvent.setup();
    setup({ status: "AWAITING_PAYMENT" });
    const card = nowCard();
    expect(within(card).getByRole("heading", { name: "Waiting on Hilton to pay" })).toBeTruthy();
    expect(card.textContent).toContain("$5,000.00 outstanding · INV-0041");
    await user.click(within(card).getByRole("button", { name: "Record payment" }));
    expect(screen.getByTestId("record-payment")).toBeTruthy();
  });

  it("nothing invoiced after a yes: Raise the deposit opens the partial invoice; Invoice in full raises a draft", async () => {
    const user = userEvent.setup();
    setReads({ "invoices:listForProject": [], "quotes:revisionStateForProject": { revision: 3, liveQuote: { ...SENT_QUOTE, status: "ACCEPTED" } } });
    setup({ status: "AWAITING_PAYMENT" });
    const card = nowCard();
    expect(card.textContent).toContain("Nothing invoiced yet · Hilton pays 25% up front");
    await user.click(within(card).getByRole("button", { name: "Raise the deposit" }));
    expect(screen.getByTestId("partial-invoice")).toBeTruthy();
    await user.click(within(card).getByRole("button", { name: "Invoice in full" }));
    expect(createInvoice).toHaveBeenCalledWith("p1", "c1", { kind: "FULL" });
  });

  it("a blocker holds prep: the verdict in red words, and its fix is the one step", async () => {
    const user = userEvent.setup();
    const { onOpenDiscussion } = setup();
    const card = nowCard();
    expect(within(card).getByRole("heading", { name: "Prep is held" })).toBeTruthy();
    expect(card.textContent).toContain("1 blocking discussion holds prep.");
    await user.click(within(card).getByRole("button", { name: "Open the discussion" }));
    expect(onOpenDiscussion).toHaveBeenCalled();
  });

  it("all clear: Ready for prep, Open in warehouse goes to the job's warehouse page", async () => {
    const user = userEvent.setup();
    setReads(ALL_CLEAR);
    setup();
    await waitFor(() => expect(within(nowCard()).getByRole("heading", { name: "Ready for prep" })).toBeTruthy());
    await user.click(within(nowCard()).getByRole("button", { name: "Open in warehouse" }));
    expect(push).toHaveBeenCalledWith("/warehouse/p1");
  });
});

describe("Overview › the header's Advance goes quiet beside the Now primary", () => {
  it("reports a shown primary, and takes it back on unmount", () => {
    const { onNowPrimaryShown, unmount } = setup({ status: "QUOTED" });
    expect(within(nowCard()).getByRole("button", { name: "Mark accepted" })).toBeTruthy();
    expect(onNowPrimaryShown).toHaveBeenLastCalledWith(true);
    unmount();
    expect(onNowPrimaryShown).toHaveBeenLastCalledWith(false);
  });

  it("no primary verb (a cancelled job): never reports one, so the header keeps its red Advance", () => {
    const { onNowPrimaryShown } = setup({ status: "CANCELLED" });
    expect(within(nowCard()).queryAllByRole("button")).toEqual([]);
    expect(onNowPrimaryShown).not.toHaveBeenCalledWith(true);
  });

  it("a primary the caller can't use is absent, and is not reported", () => {
    denied.add("invoice:update");
    const { onNowPrimaryShown } = setup({ status: "QUOTED" });
    expect(within(nowCard()).queryByRole("button", { name: "Mark accepted" })).toBeNull();
    expect(onNowPrimaryShown).not.toHaveBeenCalledWith(true);
  });
});

describe("Overview › Before the gear leaves", () => {
  it("counts what is left, lists every failing check worst first with its own fix, folds what is clear", async () => {
    const user = userEvent.setup();
    const { onOpenTab, onOpenDiscussion } = setup();
    const card = readinessCard();
    // discussion (blocking), conflicts (unknown until the one-shot answers) or not, crew, pricing, packing, incidents.
    expect(within(card).getByRole("heading").textContent).toMatch(/^Before the gear leaves · \d+ to sort$/);
    const rows = within(card).getByRole("list", { name: "Things to sort" });
    const buttons = within(rows).getAllByRole("button");
    expect(buttons[0].textContent).toContain("1 blocking discussion holds prep");
    expect(buttons.at(-1)?.textContent).toMatch(/^and \d+ more ›$/);
    await user.click(buttons[0]);
    expect(onOpenDiscussion).toHaveBeenCalled();
    await user.click(within(rows).getByRole("button", { name: /2 of 5 crew unconfirmed/ }));
    expect(onOpenTab).toHaveBeenCalledWith("labour");
    await user.click(within(rows).getByRole("button", { name: /^and \d+ more ›$/ }));
    await user.click(within(rows).getByRole("button", { name: /1 open incident on this job's gear/ }));
    expect(push).toHaveBeenCalledWith("/warehouse/p1");
    expect(within(rows).getByRole("button", { name: "show fewer" })).toBeTruthy();
    expect(card.textContent).toMatch(/\d+ of \d+ ready/);
  });

  it("double-booking is checked ONCE for the whole tab (one-shot), and a failed check is never a pass", async () => {
    conflictsQuery.mockRejectedValueOnce(new Error("boom"));
    setup();
    await waitFor(() => expect(conflictsQuery).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(readinessCard().textContent).toContain("Double-booked assets not checked"));
    expect(readinessCard().textContent).not.toContain("No assets double-booked");
    expect(queryCalls).not.toContain("reservationConflicts:projectConflicts");
    expect(queryCalls).not.toContain("maintenanceRecords:list");
  });

  it("all clear says so, with the clear checks folded under `n checks clear`", async () => {
    setReads(ALL_CLEAR);
    setup();
    const card = readinessCard();
    await waitFor(() => expect(within(card).getByRole("heading").textContent).toBe("Before the gear leaves · all clear"));
    expect(within(card).queryByRole("list", { name: "Things to sort" })).toBeNull();
    expect(card.querySelector("details summary")?.textContent).toMatch(/^\d+ checks clear/);
    expect(card.textContent).toContain("No assets double-booked");
  });

  it("from Out onward: the Now card says the state; only incidents and discussions still list, under Still open", () => {
    setup({ status: "CHECKED_OUT" });
    expect(within(nowCard()).getByRole("heading").textContent).toBe("Out — the gear has left the warehouse.");
    const card = readinessCard();
    expect(within(card).getByRole("heading").textContent).toBe("Still open · 2 to sort");
    const rows = within(card).getAllByRole("button").map((b) => b.textContent);
    expect(rows).toEqual([expect.stringContaining("1 blocking discussion open"), expect.stringContaining("1 open incident")]);
    expect(card.textContent).not.toContain("crew unconfirmed");
  });

  it("a template has no Now, readiness, money or recent activity: only Where and Who", () => {
    setup({}, true);
    expect(screen.queryByRole("region", { name: "Where this job is" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Readiness" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Recent activity" })).toBeNull();
    expect(facts().querySelectorAll("dt").length).toBe(2);
  });
});

describe("Overview › When · Where · Who · Money · Recent", () => {
  it("one fact each, with its one link", async () => {
    const user = userEvent.setup();
    const { onOpenTab } = setup();
    const f = facts();
    expect([...f.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["When", "Where", "Who", "Money"]);
    expect(f.textContent).toMatch(/Thu,? 12 – Sat,? 14 Nov/);
    expect(f.textContent).toContain("3 days · no separate job window");
    expect(f.textContent).toContain("Hilton Sydney · Grand Ballroom");
    expect(f.textContent).toContain("PM Jayden Cole · crew 5 · 2 unconfirmed · Site Priya Shah 0412 555 019");
    expect(within(f).getAllByRole("link", { name: "Hilton" })[0].getAttribute("href")).toBe("/clients/c1");
    expect(within(f).getByRole("link", { name: "Directions ›" }).getAttribute("href")).toContain("google.com/maps");
    expect(f.textContent).toContain("$5,000.00 outstanding · INV-0041");

    await user.click(within(f).getByRole("button", { name: "Edit dates" }));
    expect(push).toHaveBeenLastCalledWith("/projects/p1?tab=overview&edit=1");
    await user.click(within(f).getByRole("button", { name: "Logistics ›" }));
    expect(onOpenTab).toHaveBeenCalledWith("labour");
    await user.click(within(f).getByRole("button", { name: "Finance ›" }));
    expect(onOpenTab).toHaveBeenCalledWith("finance");
  });

  it("a missing venue says so with Add venue; no client is not an invoicing line", async () => {
    const user = userEvent.setup();
    setup({ location: null, clientId: null, client: null });
    const f = facts();
    expect(f.textContent).toContain("No venue yet");
    await user.click(within(f).getAllByRole("button", { name: "Add venue" })[0]);
    expect(push).toHaveBeenLastCalledWith("/projects/p1?tab=overview&edit=1");
    expect(f.textContent).toContain("No client to invoice yet");
  });

  it("Recent is one folded line from the BOUNDED audit read; All activity › only when /activity opens", () => {
    setup();
    expect(queryCalls).toContain("activityLog:recentForProject");
    expect(queryCalls).not.toContain("activityLog:listByEntity");
    const recent = screen.getByRole("region", { name: "Recent activity" });
    expect(recent.querySelector("summary")?.textContent).toContain("Recent · last change 1h ago by Mel");
    expect(recent.textContent).toContain("Mel recorded a payment");
    expect(within(recent).getByRole("link", { name: "All activity" }).getAttribute("href")).toBe("/activity?entityType=project&entityId=p1");
    cleanup();
    canSeeActivity = false;
    setup();
    expect(within(screen.getByRole("region", { name: "Recent activity" })).queryByRole("link", { name: "All activity" })).toBeNull();
  });

  it("no history yet: Recent is absent, not 'nothing happened'", () => {
    setReads({ "activityLog:recentForProject": { items: [] } });
    setup();
    expect(screen.queryByRole("region", { name: "Recent activity" })).toBeNull();
  });

  it("no tile strip and no margin", () => {
    setup();
    expect(screen.queryByText(/margin/i)).toBeNull();
    for (const label of ["Equipment", "Services", "Crew", "Total"]) {
      expect(within(facts()).queryByText(label, { exact: true })).toBeNull();
    }
  });
});
