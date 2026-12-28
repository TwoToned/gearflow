// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { LineRowList, visibleRowIds, type LeadColumn, type RowExpansion } from "@/components/ui/line-row";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { FactColumn, LineRowData } from "@/lib/primitives/types";

const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mobile.value }));

const columns: FactColumn[] = [{ id: "total", header: "Total", align: "end" }];

const crewMenu = { items: [{ key: "remove", label: "Remove", group: "danger" as const, danger: true, onSelect: vi.fn() }] };

function crewChild(id: string): LineRowData {
  return {
    id,
    kind: "crew",
    title: "Sam Lee",
    titleNode: <strong data-testid="crew-title">Sam Lee</strong>,
    lead: <span data-testid="crew-avatar">SL</span>,
    actioned: true,
    menu: crewMenu,
    facts: {},
  };
}

const rows: LineRowData[] = [
  {
    id: "j1",
    kind: "job",
    title: "Opening night",
    subtitle: "Acme",
    status: { label: "Confirmed", intent: "success" },
    facts: { total: { kind: "money", amount: 1200 } },
    children: [crewChild("c1")],
  },
  { id: "j2", kind: "job", title: "Strike", status: { label: "Quoted", intent: "neutral" }, facts: {} },
];

function List(props: { leadColumn?: LeadColumn; expansion?: RowExpansion; data?: LineRowData[] }) {
  const data = props.data ?? rows;
  const selection = useRowSelection(visibleRowIds([{ section: { id: "s", title: "s" }, rows: data }]));
  return <LineRowList rows={data} columns={columns} selection={selection} leadColumn={props.leadColumn} expansion={props.expansion} />;
}

describe("phone row status word (S2)", () => {
  beforeEach(() => {
    mobile.value = true;
  });

  it("prints the status word above the right-side fact, and alone when there is no fact", () => {
    render(<List />);
    const first = document.querySelector('[data-row-id="j1"]') as HTMLElement;
    expect(within(first).getByText("Confirmed")).toBeTruthy();
    expect(first.textContent).toMatch(/Confirmed.*1,?200/);
    const second = document.querySelector('[data-row-id="j2"]') as HTMLElement;
    expect(within(second).getByText("Quoted")).toBeTruthy();
  });
});

describe("leading column", () => {
  beforeEach(() => {
    mobile.value = false;
  });

  it("renders its header and a cell per row, before the title, on desktop only", () => {
    const leadColumn: LeadColumn = { header: "#", cell: (r) => <span data-testid={`num-${r.id}`}>{r.id.toUpperCase()}</span> };
    const { unmount } = render(<List leadColumn={leadColumn} />);
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers.indexOf("#")).toBeGreaterThan(0);
    expect(headers.indexOf("#")).toBeLessThan(headers.indexOf("Item"));
    expect(screen.getByTestId("num-j1").textContent).toBe("J1");
    unmount();
    mobile.value = true;
    render(<List leadColumn={leadColumn} />);
    expect(screen.queryByTestId("num-j1")).toBeNull();
  });
});

describe("subtitle as a node", () => {
  it("desktop shows the node as given; phone shows it with the folded facts after it", () => {
    const data: LineRowData[] = [{ id: "s1", kind: "job", title: "Rig", subtitle: <a href="/dir">Directions</a>, facts: { total: { kind: "text", label: "Mon 3" } } }];
    mobile.value = false;
    const { unmount } = render(<List data={data} />);
    expect(screen.getByRole("link", { name: "Directions" })).toBeTruthy();
    unmount();
    mobile.value = true;
    render(<List data={data} />);
    expect(screen.getByRole("link", { name: "Directions" })).toBeTruthy();
    expect(document.body.textContent).toContain("Mon 3");
  });
});

describe("controlled and default expansion", () => {
  beforeEach(() => {
    mobile.value = false;
  });

  it("defaultOpen starts every expandable row open, and a row can still be collapsed by hand", async () => {
    const user = userEvent.setup();
    render(<List expansion={{ defaultOpen: true }} />);
    expect(screen.getByTestId("crew-title")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Collapse" }));
    expect(screen.queryByTestId("crew-title")).toBeNull();
  });

  it("a controlled set decides, and a toggle reports through onChange without moving on its own", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<List expansion={{ open: new Set(), onChange }} />);
    expect(screen.queryByTestId("crew-title")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Expand" }));
    expect(onChange).toHaveBeenCalledWith("j1", true);
    expect(screen.queryByTestId("crew-title")).toBeNull();
    rerender(<List expansion={{ open: new Set(["j1"]), onChange }} />);
    expect(screen.getByTestId("crew-title")).toBeTruthy();
  });
});

describe("child slots (Logistics crew)", () => {
  beforeEach(() => {
    mobile.value = false;
  });

  it("a non-accessory child can carry a node title, a leading avatar, a checkbox and a ⋯ that opens", async () => {
    const user = userEvent.setup();
    render(<List expansion={{ defaultOpen: true }} />);
    expect(screen.getByTestId("crew-avatar")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Select Sam Lee" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Sam Lee actions" }));
    expect(await screen.findByRole("menuitem", { name: "Remove" })).toBeTruthy();
  });

  it("is ticked only when it is actioned, and visibleRowIds lists it after its parent", () => {
    const plain: LineRowData = { ...crewChild("c2"), actioned: undefined };
    const data: LineRowData[] = [{ ...rows[0], children: [crewChild("c1"), plain] }];
    expect(visibleRowIds([{ section: { id: "s", title: "s" }, rows: data }])).toEqual(["j1", "c1"]);
  });
});

describe("a node title keeps its tags beside it (custom equipment lines)", () => {
  const flagged: LineRowData[] = [
    {
      id: "x1",
      kind: "gear",
      title: "Assorted cable",
      titleNode: <button type="button">Assorted cable</button>,
      kindTag: { label: "Custom", tone: "neutral" },
      flags: [{ label: "Internal", tone: "neutral" }],
      facts: {},
    },
  ];

  it.each([
    ["desktop", false],
    ["phone", true],
  ])("%s: the title takes its own width, so nothing after it is pushed to the far edge", (_name, phone) => {
    mobile.value = phone;
    render(<List data={flagged} />);
    const slot = screen.getByRole("button", { name: "Assorted cable" }).parentElement as HTMLElement;
    // jsdom has no layout: an unconditional grow is what stretched the title across the column.
    const classes = slot.className.split(/\s+/);
    for (const stretch of ["flex-1", "grow", "w-full"]) expect(classes).not.toContain(stretch);
    // A long name still truncates inside the column.
    expect(classes).toContain("min-w-0");
  });
});
