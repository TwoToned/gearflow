// @vitest-environment jsdom
//
// Logistics A, "One card per day" (2026-12): the headline, the day cards, the folded crew panel and the
// phone's stacked rows, rendered with realistic data. Menus are exercised by OPENING them.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { groupByDay, totalsOf, type LogisticsAssignment, type LogisticsService } from "@/lib/logistics-model";
import { mergeStops, subHireStops } from "@/lib/logistics-transport";
import { crewActions } from "@/lib/row-actions/crew";
import { serviceActions } from "@/lib/row-actions/service";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { CrewAssignmentRow } from "../crew-view";
import type { ScheduleSnapshot } from "../dates-sheet";
import { DayCards } from "../day-cards";
import { dayTag, daySummary, logisticsHeadline, peopleText, serviceSubLine, shortDaysWords } from "../day-card-model";
import { FilterNote, LogisticsHeader } from "../logistics-header";
import { useServiceExpansion } from "../logistics-state";
import { MoneyCell, TypeGlyph } from "../service-cells";
import type { ServiceRowDeps } from "../service-day-row";
import { crewCellModel } from "@/lib/logistics-model";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mobile.value }));

const VENUE = "16 Macmahon St, Hurstville";
const member = (id: string, first: string, last: string) => ({ id, firstName: first, lastName: last, image: null });
const svc = (o: Partial<LogisticsService> & { id: string }): LogisticsService => ({
  type: "LABOUR", title: o.id, date: "2026-04-21T00:00:00.000Z", endDate: null, startTime: "16:00", endTime: "22:00",
  scheduledTime: null, status: "PLANNED", address: VENUE, latitude: -33.97, longitude: 151.1, vehicleDescription: null,
  lineTotal: null, costTotal: null, crewCountRequired: 1, crewRole: { id: "r2", name: "A2", color: null }, crewAssignments: [],
  ...o,
});

const hanako = { id: "a-mic", status: "CONFIRMED", estimatedCost: 320, resolvedRate: 320, resolvedRateType: "DAILY", crewMember: member("m1", "Hanako", "Manning") };
const peter = { id: "a-pm", status: "PENDING", estimatedCost: 300, resolvedRate: 300, resolvedRateType: "DAILY", crewMember: member("m2", "Peter", "Miller") };

const services: LogisticsService[] = [
  svc({ id: "Delivery & Bump In", type: "DELIVERY", startTime: "09:00", endTime: "10:00", scheduledTime: "09:00", crewRole: null, crewCountRequired: 2, crewAssignments: [{ ...peter, id: "a-del", status: "CONFIRMED" }] }),
  svc({ id: "Mic Tech · Rehearsal 1", costTotal: 320, crewAssignments: [hanako] }),
  svc({ id: "Audio Engineer · Rehearsal 1", crewRole: { id: "r1", name: "A1", color: null }, crewAssignments: [peter] }),
  svc({ id: "Mic Tech · Show 1", date: "2026-04-23T00:00:00.000Z", startTime: "17:30", endTime: "22:30", lineTotal: 160, costTotal: 120, crewAssignments: [hanako] }),
  svc({ id: "Tech Checks Day", type: "MISC", date: "2026-03-29T00:00:00.000Z", startTime: "18:00", endTime: "21:00", address: "6/40 Waterview St, Carlton", latitude: -33.9, longitude: 151.2, crewCountRequired: 0, crewRole: null, status: "CONFIRMED" }),
];

const schedule: ScheduleSnapshot = { rentalStart: "2026-04-21", rentalEnd: "2026-04-25", loadIn: "", loadInTime: "", loadOut: "", loadOutTime: "" };
const SH = [{ id: "sh1", supplierId: "sup1", orderNumber: "SH-0001", status: "CONFIRMED", hireStart: Date.UTC(2026, 3, 21), hireEnd: Date.UTC(2026, 3, 25) }];
const stops = subHireStops(SH, () => "Resolution X");

const crewRows = new Map<string, CrewAssignmentRow>([
  ["a-pm", { id: "a-pm", status: "PENDING", phase: "SHOW", startTime: "16:00", endTime: "22:00", crewMember: { id: "m2", firstName: "Peter", lastName: "Miller", email: "p@x.com" }, crewRole: { id: "r1", name: "A1" } }],
  ["a-mic", { id: "a-mic", status: "CONFIRMED", crewMember: { id: "m1", firstName: "Hanako", lastName: "Manning", email: null } }],
]);

type Spy<F extends (...args: never[]) => void> = ReturnType<typeof vi.fn<F>>;
interface Spies {
  onOpen: Spy<(s: LogisticsService) => void>;
  onAddCrew: Spy<(serviceId: string) => void>;
  onSendOffers: Spy<(ids: string[]) => void>;
  onSetCrewStatus: Spy<(a: LogisticsAssignment, status: string) => void>;
  onOpenOrder: Spy<(subHireId: string) => void>;
}

function Harness({ canEdit = true, showCost = false, spies, list = services }: { canEdit?: boolean; showCost?: boolean; spies: Spies; list?: LogisticsService[] }) {
  const groups = mergeStops(groupByDay(list), stops);
  const selection = useRowSelection(list.map((s) => s.id));
  const { expansion, expandAll } = useServiceExpansion(list);
  const d: ServiceRowDeps = {
    venueAddress: VENUE,
    showCost,
    selection: mobile.value ? undefined : selection,
    isOpen: (id) => expansion.open.has(id),
    onToggle: (id) => expansion.onChange(id, !expansion.open.has(id)),
    menuFor: (s) => serviceActions(s, { onEdit: () => {}, onPickCrew: () => {}, onDelete: () => {} }),
    onOpen: spies.onOpen,
    onSetStatus: canEdit ? () => {} : undefined,
    crew: {
      crewById: crewRows,
      conflicts: { "a-pm": { severity: "hard", label: "Booked: #2338 Hilton" } },
      menuFor: (a) => crewActions({ id: a.id, name: a.crewMember.firstName, status: a.status }, { onSendOffer: () => {}, onSetStatus: () => {}, onRemove: () => {} }),
      onSetStatus: canEdit ? spies.onSetCrewStatus : undefined,
      onAddCrew: canEdit ? spies.onAddCrew : undefined,
      onSendOffers: canEdit ? spies.onSendOffers : undefined,
      onRequestAvailability: canEdit ? () => {} : undefined,
    },
  };
  return (
    <>
      <span data-testid="count">{selection.count}</span>
      <button onClick={expandAll.expandAll}>expand all</button>
      <button onClick={expandAll.collapseAll}>collapse all</button>
      <DayCards groups={groups} schedule={schedule} d={d} onOpenOrder={spies.onOpenOrder} />
    </>
  );
}

const spiesOf = (): Spies => ({
  onOpen: vi.fn<(s: LogisticsService) => void>(),
  onAddCrew: vi.fn<(serviceId: string) => void>(),
  onSendOffers: vi.fn<(ids: string[]) => void>(),
  onSetCrewStatus: vi.fn<(a: LogisticsAssignment, status: string) => void>(),
  onOpenOrder: vi.fn<(subHireId: string) => void>(),
});

beforeEach(() => {
  mobile.value = false;
});

describe("the day-card words (pure)", () => {
  it("the headline counts the run, then says what needs you, or that every call is confirmed", () => {
    const h = logisticsHeadline(services, totalsOf(services));
    expect(h.title).toBe("5 services over 3 days");
    // A PENDING call fills its seat (it is still to be offered): only the delivery is short.
    expect(h.needs).toBe("1 short of crew · 1 to offer");
    expect(h.settled).toBe("");
    const done = [svc({ id: "a", crewAssignments: [hanako] }), svc({ id: "b", crewAssignments: [{ ...hanako, id: "x" }] })];
    expect(logisticsHeadline(done, totalsOf(done))).toEqual({ title: "2 services on Tue 21 Apr", needs: "", settled: "every crew call confirmed" });
  });

  it("a day's tag comes from the job window, with its time", () => {
    expect(dayTag("2026-04-21", schedule)).toBe("Load in");
    expect(dayTag("2026-04-25", { ...schedule, loadOut: "2026-04-25", loadOutTime: "22:30" })).toBe("Load out · 22:30");
    expect(dayTag("2026-04-23", schedule)).toBe("");
    expect(dayTag("2026-04-21", { ...schedule, rentalEnd: "2026-04-21" })).toBe("Load in and out");
  });

  it("a day's summary counts services, crew and stops; the money is the charge on the quote, blank when none", () => {
    const [, tue] = mergeStops(groupByDay(services), stops);
    expect(daySummary(tue)).toEqual({ counts: "3 services · 3 crew · 1 sub-hire stop", charge: null, needed: 1 });
    const thu = groupByDay(services).find((g) => g.key === "2026-04-23")!;
    expect(daySummary(thu).charge).toBe(160);
  });

  it("the sub-line: the type unless the title says it, the truck time, `at …` only away from the venue", () => {
    expect(serviceSubLine(services[0], VENUE)).toBe("Delivery · drop 09:00");
    expect(serviceSubLine(services[1], VENUE)).toBe("Labour");
    expect(serviceSubLine(services[4], VENUE)).toBe("Misc · at 6/40 Waterview St, Carlton");
    expect(serviceSubLine(svc({ id: "Delivery", type: "DELIVERY" }), VENUE)).toBe("");
  });

  it("people: names then the role, three or more folded, empty with nobody", () => {
    expect(peopleText(crewCellModel(services[1]))).toBe("Hanako Manning · A2");
    const three = svc({ id: "x", crewRole: null, crewAssignments: [hanako, peter, { ...peter, id: "z", crewMember: member("m3", "Jo", "Lee") }] });
    expect(peopleText(crewCellModel(three))).toBe("Hanako Manning, Peter Miller +1");
    expect(peopleText(crewCellModel(services[4]))).toBe("");
  });

  it("a run short on only some days names them", () => {
    const run = svc({
      id: "run", date: "2026-11-16T00:00:00.000Z", endDate: "2026-11-18T00:00:00.000Z",
      crewAssignments: [{ ...hanako, startDate: "2026-11-16T00:00:00.000Z", endDate: "2026-11-16T00:00:00.000Z" }],
    });
    expect(shortDaysWords(run)).toBe("Tue, Wed short");
    expect(shortDaysWords(services[1])).toBe("");
  });
});

describe("day cards (desktop)", () => {
  it("one card per day, its date, the load-in tag and the day's summary; rows in call order with sub-lines", () => {
    render(<Harness spies={spiesOf()} />);
    const tue = screen.getByRole("region", { name: "Tue 21 Apr" });
    expect(within(tue).getByText("Load in")).toBeTruthy();
    expect(within(tue).getByText(/3 services · 3 crew · 1 sub-hire stop/)).toBeTruthy();
    // The day head and the short row's people cell each say it, at their own level.
    expect(within(tue).getAllByText("1 needed")).toHaveLength(2);
    expect(within(tue).getByText("09:00 – 10:00")).toBeTruthy();
    expect(within(tue).getByText("Delivery · drop 09:00")).toBeTruthy();
    expect(within(tue).getByText("Hanako Manning · A2")).toBeTruthy();
    // Away from the venue: the address and its own Directions.
    const sun = screen.getByRole("region", { name: "Sun 29 Mar" });
    expect(within(sun).getByText("Misc · at 6/40 Waterview St, Carlton")).toBeTruthy();
    expect(within(sun).getByRole("link", { name: "Directions" }).getAttribute("href")).toContain("-33.9,151.2");
    expect(within(sun).getByText("No crew")).toBeTruthy();
    // The money column: a price in figures, `internal` for a cost-only service, never $0.
    const thu = screen.getByRole("region", { name: "Thu 23 Apr" });
    expect(within(thu).getAllByText("$160").length).toBeGreaterThan(0);
    expect(within(tue).getByText("internal")).toBeTruthy();
    expect(screen.queryByText("$0")).toBeNull();
    // Crew are folded: nobody's rate shows until a people cell opens.
    expect(screen.queryByText(/\/day/)).toBeNull();
  });

  it("sub-hire stops ride their day with no money, no status and no checkbox, and open the order", async () => {
    const user = userEvent.setup();
    const spies = spiesOf();
    render(<Harness spies={spies} />);
    expect(screen.getByText("Collect from Resolution X")).toBeTruthy();
    const sat = screen.getByRole("region", { name: "Sat 25 Apr" });
    expect(within(sat).getByText("Return to Resolution X")).toBeTruthy();
    expect(within(sat).queryByRole("checkbox")).toBeNull();
    await user.click(screen.getAllByRole("button", { name: "Open order SH-0001" })[0]);
    expect(spies.onOpenOrder).toHaveBeenCalledWith("sh1");
  });

  it("the row opens the sheet; its ⋯ holds the single-row verbs, delete last; a tick selects it", async () => {
    const user = userEvent.setup();
    const spies = spiesOf();
    render(<Harness spies={spies} />);
    await user.click(screen.getByText("Mic Tech · Show 1"));
    expect(spies.onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "Mic Tech · Show 1" }));
    await user.click(screen.getByRole("button", { name: "Delivery & Bump In actions" }));
    expect(await screen.findByRole("menuitem", { name: /Edit/ })).toBeTruthy();
    const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(items[items.length - 1]).toMatch(/Delete/);
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("checkbox", { name: "Select Mic Tech · Show 1" }));
    expect(screen.getByTestId("count").textContent).toBe("1");
    expect(spies.onOpen).toHaveBeenCalledTimes(1);
  });

  it("the people cell folds the crew open: rate, clash, the status menu that emails nobody, the call ⋯ and the crew links", async () => {
    const user = userEvent.setup();
    const spies = spiesOf();
    render(<Harness spies={spies} />);
    const toggle = screen.getByRole("button", { name: "Audio Engineer · Rehearsal 1 crew" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(toggle).getByText("1 to offer")).toBeTruthy();
    await user.click(toggle);
    const panel = screen.getByRole("group", { name: "Audio Engineer · Rehearsal 1 crew" });
    expect(within(panel).getByText(/\$300\/day/)).toBeTruthy();
    expect(within(panel).getByText("Booked: #2338 Hilton")).toBeTruthy();
    await user.click(within(panel).getByRole("button", { name: "Peter Miller status" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText("Sets the status. Nobody is emailed.")).toBeTruthy();
    await user.click(within(menu).getByRole("menuitem", { name: "Offered" }));
    expect(spies.onSetCrewStatus).toHaveBeenCalledWith(expect.objectContaining({ id: "a-pm" }), "OFFERED");
    await user.click(within(panel).getByRole("button", { name: "Peter Miller actions" }));
    const callMenu = await screen.findByRole("menu");
    expect(within(callMenu).getByRole("menuitem", { name: /Send offer/ })).toBeTruthy();
    await user.keyboard("{Escape}");
    await user.click(within(panel).getByRole("button", { name: "Send 1 offer" }));
    expect(spies.onSendOffers).toHaveBeenCalledWith(["a-pm"]);
    await user.click(within(panel).getByRole("button", { name: "+ Add crew" }));
    expect(spies.onAddCrew).toHaveBeenCalledWith("Audio Engineer · Rehearsal 1");
    expect(within(panel).getByRole("button", { name: "Request availability" })).toBeTruthy();
    // Opening the crew is not opening the sheet.
    expect(spies.onOpen).not.toHaveBeenCalled();
  });

  it("a short service's link says how many are needed", async () => {
    const user = userEvent.setup();
    render(<Harness spies={spiesOf()} />);
    await user.click(screen.getByRole("button", { name: "Delivery & Bump In crew" }));
    expect(screen.getByRole("button", { name: "+ Add crew · 1 needed" })).toBeTruthy();
  });

  it("Expand all opens every panel, Collapse all folds them", async () => {
    const user = userEvent.setup();
    render(<Harness spies={spiesOf()} />);
    expect(screen.queryAllByRole("group", { name: / crew$/ })).toHaveLength(0);
    await user.click(screen.getByText("expand all"));
    expect(screen.getAllByRole("group", { name: / crew$/ })).toHaveLength(services.length);
    await user.click(screen.getByText("collapse all"));
    expect(screen.queryAllByRole("group", { name: / crew$/ })).toHaveLength(0);
  });

  it("pay withheld and no edit rights: no rate, plain words, no crew links", async () => {
    const user = userEvent.setup();
    const redacted = [svc({ id: "Bump", crewAssignments: [{ id: "a-mic", status: "CONFIRMED", crewMember: member("m1", "Hanako", "Manning") }] })];
    render(<Harness spies={spiesOf()} canEdit={false} list={redacted} />);
    await user.click(screen.getByRole("button", { name: "Bump crew" }));
    expect(screen.queryByText(/\/day/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Hanako Manning status" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add crew/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Bump status" })).toBeNull();
  });
});

describe("money cell", () => {
  const s = svc({ id: "m", lineTotal: 600, costTotal: 380 });
  it("shows the price; with Show cost and a server-sent cost, `cost $380 · 37%` under it", () => {
    const { rerender } = render(<MoneyCell s={s} showCost />);
    expect(screen.getByText("$600")).toBeTruthy();
    expect(screen.getByText("cost $380 · 37%")).toBeTruthy();
    rerender(<MoneyCell s={s} showCost={false} />);
    expect(screen.queryByText(/cost \$/)).toBeNull();
    rerender(<MoneyCell s={{ ...s, costTotal: undefined }} showCost />);
    expect(screen.queryByText(/cost \$/)).toBeNull();
  });
  it("a negative margin is red; an unpriced service with a cost reads internal; nothing reads $0", () => {
    const { rerender } = render(<MoneyCell s={{ ...s, lineTotal: 300 }} showCost />);
    expect(screen.getByText("cost $380 · -27%").className).toContain("text-t-out");
    rerender(<MoneyCell s={{ ...s, lineTotal: null }} showCost={false} />);
    expect(screen.getByText("internal")).toBeTruthy();
    rerender(<MoneyCell s={{ ...s, lineTotal: null, costTotal: null }} showCost={false} />);
    expect(document.body.textContent).not.toContain("$0");
  });
  it("the type glyph is labelled with the type word", () => {
    render(<TypeGlyph type="BUMP_IN" />);
    expect(screen.getByRole("img", { name: "Bump in" })).toBeTruthy();
  });
});

describe("day cards (phone)", () => {
  it("rows stack: name and start time, then who and the status; no checkboxes; the panel carries the where-line and Directions", async () => {
    mobile.value = true;
    const user = userEvent.setup();
    render(<Harness spies={spiesOf()} />);
    const sun = screen.getByRole("region", { name: "Sun 29 Mar" });
    expect(within(sun).getByText("Tech Checks Day")).toBeTruthy();
    expect(within(sun).getByText("18:00")).toBeTruthy();
    expect(within(sun).queryByText("Misc · at 6/40 Waterview St, Carlton")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    // The day head keeps the money only.
    const thu = screen.getByRole("region", { name: "Thu 23 Apr" });
    expect(within(thu).queryByText(/services/)).toBeNull();
    expect(within(thu).getByText("$160")).toBeTruthy();
    await user.click(within(sun).getByRole("button", { name: "Tech Checks Day crew" }));
    expect(within(sun).getByText("Misc · at 6/40 Waterview St, Carlton")).toBeTruthy();
    expect(within(sun).getByRole("link", { name: "Directions" })).toBeTruthy();
  });
});

describe("header", () => {
  it("one headline, the needs as a link to Needs crew, and the venue and money once", async () => {
    const user = userEvent.setup();
    const onNeeds = vi.fn();
    render(
      <LogisticsHeader
        headline={logisticsHeadline(services, totalsOf(services))}
        onNeeds={onNeeds}
        site={{ venue: "Hurstville Entertainment Centre", address: VENUE, directions: "https://maps.example/x" }}
        totals={[{ label: "On quote", amount: 960 }, { label: "Cost", amount: 700 }, { label: "Margin", amount: 260 }]}
        actions={<button>Crew 3</button>}
      />,
    );
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("5 services over 3 days · 1 short of crew · 1 to offer");
    await user.click(screen.getByRole("button", { name: "1 short of crew · 1 to offer" }));
    expect(onNeeds).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/At Hurstville Entertainment Centre, 16 Macmahon St, Hurstville/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Directions" })).toBeTruthy();
    expect(screen.getByText("$960 on the quote")).toBeTruthy();
    expect(screen.getByText("cost $700")).toBeTruthy();
    expect(screen.getByText("margin $260")).toBeTruthy();
  });

  it("nothing priced: no money words; a filter says what it shows and clears", async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    render(
      <>
        <LogisticsHeader onNeeds={() => {}} site={{ venue: "", address: "", directions: null }} totals={[{ label: "On quote", amount: null }]} actions={null} />
        <FilterNote lane="needs" q="rig" onClear={onClear} />
      </>,
    );
    expect(screen.queryByText(/on the quote/)).toBeNull();
    expect(screen.getByText(/Showing Needs crew · matching "rig"/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show all" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
