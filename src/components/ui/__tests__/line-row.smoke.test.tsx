// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { LineRowList, LineRowSection, visibleRowIds, type LineRowListSection } from "@/components/ui/line-row";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { FactColumn, LineRowData } from "@/lib/primitives/types";

const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mobile.value }));

const columns: FactColumn[] = [
  { id: "qty", header: "Qty", align: "end" },
  { id: "price", header: "Price", align: "end" },
];

const menu = { items: [{ key: "e", label: "Edit", group: "edit" as const, onSelect: vi.fn() }] };
const rows: LineRowData[] = [
  {
    id: "a", kind: "gear", title: "Moving head", subtitle: "LX", tags: ["MH-01"],
    flags: [{ label: "Short 2", tone: "error" }],
    glyphs: [{ key: "plannedCase", tooltip: "Planned → LX-04" }],
    facts: { qty: { kind: "qty", value: 4 }, price: { kind: "money", amount: null } },
    menu,
    children: [{ id: "a1", kind: "gear", title: "Clamp", facts: { qty: { kind: "qty", value: 4 } } }],
  },
  { id: "b", kind: "gear", title: "Par can", facts: { qty: { kind: "qty", value: 2 }, price: { kind: "money", amount: 10 } }, menu },
  { id: "c", kind: "gear", title: "Fresnel", facts: { qty: { kind: "qty", value: 1 } }, menu },
];

function Harness({ onOpen }: { onOpen?: () => void }) {
  const ids = rows.map((r) => r.id);
  const selection = useRowSelection(ids);
  const data = onOpen ? rows.map((r) => ({ ...r, onOpen })) : rows;
  return (
    <>
      <span data-testid="count">{selection.count}</span>
      <LineRowList rows={data} columns={columns} selection={selection} />
    </>
  );
}

describe("LineRow", () => {
  beforeEach(() => {
    mobile.value = false;
  });

  it("desktop: renders a table with facts as columns, blank money as a dash, ⋯ always rendered", () => {
    render(<Harness />);
    expect(screen.getByRole("columnheader", { name: "Price" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /actions$/ })).toHaveLength(3);
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByText("Short 2")).toBeTruthy();
  });

  it("desktop: a blank money cell is the same plain dash as a blank text cell (never a narrower mono one)", () => {
    render(<Harness />);
    const dash = screen.getByText("—");
    expect(dash.className).not.toMatch(/font-mono/);
    expect(dash.className).toContain("text-ink-2");
  });

  it("desktop: a start-aligned column after an end-aligned one keeps its distance (no `— —` running together)", () => {
    const cols: FactColumn[] = [
      { id: "qty", header: "Assets", align: "end" },
      { id: "when", header: "Last movement" },
      { id: "where", header: "Where" },
    ];
    const one: LineRowData[] = [{ id: "r", kind: "gear", title: "Shelf", facts: { qty: { kind: "qty", value: 0 }, when: { kind: "text", label: "8 Dec" }, where: { kind: "text", label: "Bay" } } }];
    render(<LineRowList rows={one} columns={cols} />);
    const cellOf = (text: string) => screen.getByText(text).closest("td")!;
    expect(cellOf("8 Dec").className).toContain("pl-6");
    expect(screen.getByRole("columnheader", { name: "Last movement" }).className).toContain("pl-6");
    expect(cellOf("Bay").className).not.toContain("pl-6");
    expect(cellOf("0").className).not.toContain("pl-6");
  });

  it("desktop: shift-click selects the range in DOM order and the header box follows", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("checkbox", { name: "Select Moving head" }));
    await user.keyboard("{Shift>}");
    await user.click(screen.getByRole("checkbox", { name: "Select Fresnel" }));
    await user.keyboard("{/Shift}");
    expect(screen.getByTestId("count").textContent).toBe("3");
    expect(screen.getByRole("checkbox", { name: "Select page" }).getAttribute("data-state")).toBe("checked");
    await user.click(screen.getByRole("checkbox", { name: "Select page" }));
    expect(screen.getByTestId("count").textContent).toBe("0");
  });

  it("desktop: children expand to 44px rows with no ⋯", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Expand" }));
    const child = document.querySelector("[data-child-row]")!;
    expect(child.className).toContain("h-11");
    expect(child.querySelector("button")).toBeNull();
  });

  it("opens on a whole-row click but not on a control inside it", async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(<Harness onOpen={onOpen} />);
    await user.click(screen.getByText("Par can"));
    expect(onOpen).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("checkbox", { name: "Select Par can" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("a glyph tooltip opens", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.hover(screen.getByRole("button", { name: "Planned → LX-04" }));
    expect((await screen.findAllByText("Planned → LX-04")).length).toBeGreaterThan(0);
  });

  it("phone: a card with folded facts, first qty on the right, 40px ⋯, 22px checkbox", async () => {
    mobile.value = true;
    render(<Harness />);
    expect(document.querySelector("table")).toBeNull();
    const card = document.querySelector("[data-row-id='b']")!;
    expect(card.textContent).toContain("2");
    expect(card.textContent).toContain("$10");
    expect(card.textContent).not.toContain("$10.00"); // no cents in lists
    const more = screen.getAllByRole("button", { name: /actions$/ })[0];
    expect(more.className).toContain("size-10");
    // The Checkbox owns its phone size (22px box, prototype `.lrow .cb`), not a per-list override.
    expect(screen.getAllByRole("checkbox")[0].querySelector("[data-checkbox-box]")!.className).toContain("max-md:size-[22px]");
    await waitFor(() => expect(screen.getAllByRole("button", { name: /actions$/ })).toHaveLength(3));
  });

  it("desktop money is whole dollars; blank money is a dash", () => {
    render(<Harness />);
    expect(screen.getByText("$10")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("phone: a blank money fact is skipped in the subtitle, not shown as a dash", () => {
    mobile.value = true;
    render(<Harness />);
    expect(document.querySelector("[data-row-id='a']")!.textContent).not.toContain("—");
  });

  it("a flag never crushes the title: in a narrow column the title line wraps, so the flag drops under it", () => {
    const row: LineRowData = { id: "t", kind: "gear", title: "TTP00001", href: "/a", flags: [{ label: "job overdue", tone: "error" }], facts: {} };
    render(<LineRowList rows={[row]} columns={columns} />);
    const line = screen.getByText("TTP00001").parentElement!;
    expect(line.className).toContain("flex-wrap");
    expect(line.contains(screen.getByText("job overdue"))).toBe(true);
  });

  it("a phone-only flag (it repeats a desktop column) is dropped on desktop and kept on a phone", () => {
    const row: LineRowData = { id: "s", kind: "gear", title: "4099", flags: [{ label: "Short 1", tone: "warning", phoneOnly: true }], facts: {} };
    const { unmount } = render(<LineRowList rows={[row]} columns={columns} />);
    expect(screen.queryByText("Short 1")).toBeNull();
    unmount();
    mobile.value = true;
    render(<LineRowList rows={[row]} columns={columns} />);
    expect(screen.getByText("Short 1")).toBeTruthy();
  });

  it("a phone-only subtitle (it repeats a desktop column) is dropped on desktop and kept on a phone", () => {
    const row: LineRowData = { id: "q", kind: "job", title: "#2341 v3", subtitle: "Hilton gala", subtitleOnPhone: true, facts: {} };
    const { unmount } = render(<LineRowList rows={[row]} columns={columns} />);
    expect(screen.queryByText("Hilton gala")).toBeNull();
    unmount();
    mobile.value = true;
    render(<LineRowList rows={[row]} columns={columns} />);
    expect(document.querySelector("[data-row-id='q']")!.textContent).toContain("Hilton gala");
  });

  it("a flag never wraps or shrinks beside a truncating title", () => {
    mobile.value = true;
    render(<Harness />);
    const flag = screen.getByText("Short 2");
    expect(flag.className).toContain("whitespace-nowrap");
    expect(flag.className).toContain("shrink-0");
    expect(flag.parentElement!.querySelector("span.truncate, a.truncate")).toBeTruthy();
  });

  it("an accessory child renders its primary button and ⋯; other children get neither", async () => {
    const onPrimary = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const user = userEvent.setup();
    const parent: LineRowData = {
      id: "p", kind: "gear", title: "Desk", facts: {},
      children: [
        { id: "acc", kind: "accessory", title: "PSU", facts: {}, primary: { label: "Pack 2 with parent", onSelect: onPrimary }, menu },
        { id: "kit", kind: "gear", title: "Cable", facts: {}, primary: { label: "Nope", onSelect: vi.fn() }, menu },
      ],
    };
    render(<LineRowList rows={[parent]} columns={[]} />);
    await user.click(screen.getByRole("button", { name: "Expand" }));
    await user.click(screen.getByRole("button", { name: "Pack 2 with parent" }));
    expect(onPrimary).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "PSU actions" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Nope" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cable actions" })).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("desktop: a cell override wins over the fact, on a row and on a child; phone ignores it", async () => {
    const user = userEvent.setup();
    const row: LineRowData = {
      id: "r", kind: "gear", title: "Desk",
      facts: { qty: { kind: "qty", value: 4 } },
      cells: { qty: <input aria-label="qty cell" defaultValue="9" /> },
      children: [{ id: "k", kind: "accessory", title: "PSU", facts: { qty: { kind: "qty", value: 1 } }, cells: { qty: <span>7/12</span> } }],
    };
    const { unmount } = render(<LineRowList rows={[row]} columns={columns} />);
    expect(screen.getByLabelText("qty cell")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Expand" }));
    expect(screen.getByText("7/12")).toBeTruthy();
    unmount();
    mobile.value = true;
    render(<LineRowList rows={[row]} columns={columns} />);
    expect(screen.queryByLabelText("qty cell")).toBeNull();
    expect(document.querySelector("[data-row-id='r']")!.textContent).toContain("4");
  });

  it("wrapRow wraps the row element and dragHandle renders in the select cell (desktop)", () => {
    const wrap = vi.fn((_r: LineRowData, el: React.ReactElement) => React.cloneElement(el as React.ReactElement<{ "data-wrapped": string }>, { "data-wrapped": "yes" }));
    render(<LineRowList rows={rows} columns={columns} wrapRow={wrap} dragHandle={(r) => <i data-testid={`grip-${r.id}`} />} />);
    expect(wrap).toHaveBeenCalledTimes(3);
    expect(document.querySelector("tr[data-row-id='b']")!.getAttribute("data-wrapped")).toBe("yes");
    expect(screen.getByTestId("grip-b")).toBeTruthy();
  });
});

describe("LineRowSection", () => {
  beforeEach(() => {
    mobile.value = false;
  });
  const onSelectAll = vi.fn();
  const section = {
    id: "s", title: "Lighting", count: 3, amount: null as number | null, flags: [{ label: "Sealed", tone: "warning" as const }],
    menu: { items: [{ key: "r", label: "Rename", group: "edit" as const, onSelect: vi.fn() }] },
    selectState: "some" as const, onToggleSelect: onSelectAll,
  };

  it("desktop: full-width row with count, flag, blank subtotal, tri-state box, menu that opens, collapse", async () => {
    const user = userEvent.setup();
    const onCollapse = vi.fn();
    render(
      <table><tbody>
        <LineRowSection section={section} columns={columns} onCollapsedChange={onCollapse} wrapSection={(el) => React.cloneElement(el as React.ReactElement<{ "data-wrapped": string }>, { "data-wrapped": "y" })} />
      </tbody></table>,
    );
    const tr = document.querySelector("tr[data-section-id='s']")!;
    expect(tr.getAttribute("data-wrapped")).toBe("y");
    expect(tr.querySelector("td")!.getAttribute("colspan")).toBe("5");
    expect(screen.getByText("Sealed")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    const box = screen.getByRole("checkbox", { name: "Select all in Lighting" });
    expect(box.getAttribute("data-state")).toBe("indeterminate");
    await user.click(box);
    expect(onSelectAll).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Collapse" }));
    expect(onCollapse).toHaveBeenCalledWith(true);
    expect(screen.getByRole("button", { name: "Expand" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Lighting actions" }));
    expect(await screen.findByText("Rename")).toBeTruthy();
  });

  it("phone: a hairline head with a subtotal and the menu", async () => {
    mobile.value = true;
    render(<LineRowSection section={{ ...section, amount: 1200 }} columns={columns} />);
    const head = document.querySelector("[data-section-id='s']")!;
    expect(head.tagName).toBe("DIV");
    expect(head.textContent).toContain("$1,200");
    expect(screen.getByRole("button", { name: "Lighting actions" })).toBeTruthy();
  });

  it("phone: the head's title keeps its line; the kind tag, note and flags go under it", () => {
    mobile.value = true;
    render(
      <LineRowSection
        section={{ ...section, amount: 1275, kindTag: { label: "Sub-hire", tone: "purple" }, note: "2 suppliers", flags: [{ label: "Combined price", tone: "info" }] }}
        columns={columns}
      />,
    );
    const title = screen.getByText("Lighting");
    const titleLine = title.parentElement!;
    expect(titleLine.textContent).not.toContain("Combined price");
    expect(titleLine.textContent).not.toContain("Sub-hire");
    const sub = titleLine.nextElementSibling!;
    expect(sub.textContent).toContain("Sub-hire");
    expect(sub.textContent).toContain("2 suppliers");
    expect(sub.textContent).toContain("Combined price");
  });

  it("desktop: the head's kind tag and flags stay beside the title", () => {
    render(
      <table><tbody><LineRowSection section={{ ...section, kindTag: { label: "Sub-hire", tone: "purple" }, flags: [{ label: "Combined price", tone: "info" }] }} columns={columns} /></tbody></table>,
    );
    const titleLine = screen.getByText("Lighting").parentElement!;
    expect(titleLine.textContent).toContain("Sub-hire");
    expect(titleLine.textContent).toContain("Combined price");
  });

  it("depth 1 is a line in its category: no band, its box in the same 48px select column as every row", () => {
    render(<table><tbody><LineRowSection section={{ ...section, depth: 1, selectState: "none" }} columns={columns} /></tbody></table>);
    const tr = document.querySelector("tr[data-section-id='s']")!;
    expect(tr.getAttribute("data-depth")).toBe("1");
    expect(tr.className).not.toContain("bg-paper-2");
    const slot = screen.getByRole("checkbox", { name: "Select all in Lighting" }).parentElement!;
    expect(slot.className).toContain("w-12");
    expect(tr.querySelector("div")!.className).not.toContain("pl-6");
  });

  it("desktop cells: aligned column cells, ⋯ in its own cell, amount omitted, wrapSection reaches the <tr>; phone ignores cells", async () => {
    const user = userEvent.setup();
    const cells = { price: <button type="button">Edit bundle</button> };
    const { unmount } = render(
      <table><tbody>
        <LineRowSection
          section={{ ...section, amount: 999, cells }}
          columns={columns}
          wrapSection={(el) => React.cloneElement(el as React.ReactElement<{ "data-wrapped": string }>, { "data-wrapped": "y" })}
        />
      </tbody></table>,
    );
    const tr = document.querySelector("tr[data-section-id='s']")!;
    expect(tr.getAttribute("data-wrapped")).toBe("y");
    // select+item span, one td per column, the ⋯ td
    expect(tr.querySelectorAll("td")).toHaveLength(1 + columns.length + 1);
    expect(tr.querySelectorAll("td")[0].getAttribute("colspan")).toBe("2");
    expect(within(tr as HTMLElement).getByRole("button", { name: "Edit bundle" })).toBeTruthy();
    expect(tr.textContent).not.toContain("$999");
    await user.click(screen.getByRole("button", { name: "Lighting actions" }));
    expect(await screen.findByText("Rename")).toBeTruthy();
    unmount();
    mobile.value = true;
    render(<LineRowSection section={{ ...section, amount: 999, cells }} columns={columns} />);
    expect(screen.queryByRole("button", { name: "Edit bundle" })).toBeNull();
    expect(document.body.textContent).toContain("$999");
  });

  it("collapsed is controllable", () => {
    render(<table><tbody><LineRowSection section={section} columns={columns} collapsed /></tbody></table>);
    expect(screen.getByRole("button", { name: "Expand" })).toBeTruthy();
  });
});

describe("LineRowList sections", () => {
  beforeEach(() => {
    mobile.value = false;
  });
  const mk = (id: string): LineRowData => ({ id, kind: "gear", title: `Item ${id}`, facts: { qty: { kind: "qty", value: 1 } } });
  const secs: LineRowListSection[] = [
    { section: { id: "s1", title: "Lighting", count: 2 }, rows: [mk("a"), mk("b")] },
    { section: { id: "s2", title: "Sound", count: 1 }, rows: [mk("c")] },
  ];

  function SecHarness() {
    const [owned] = React.useState<ReadonlySet<string>>(new Set());
    const ids = visibleRowIds(secs, owned);
    const selection = useRowSelection(ids);
    return (
      <>
        <span data-testid="count">{selection.count}</span>
        <LineRowList sections={secs} columns={columns} selection={selection} />
      </>
    );
  }

  it("one table, one header row, each section head followed by its rows in DOM order", () => {
    render(<SecHarness />);
    expect(document.querySelectorAll("table")).toHaveLength(1);
    expect(document.querySelectorAll("thead tr")).toHaveLength(1);
    const order = [...document.querySelectorAll("tbody tr")].map((r) => r.getAttribute("data-section-id") ?? r.getAttribute("data-row-id"));
    expect(order).toEqual(["s1", "a", "b", "s2", "c"]);
  });

  it("collapsing hides only that section's rows", async () => {
    const user = userEvent.setup();
    render(<SecHarness />);
    await user.click(within(document.querySelector("[data-section-id='s1']") as HTMLElement).getByRole("button", { name: "Collapse" }));
    expect(document.querySelector("[data-row-id='a']")).toBeNull();
    expect(document.querySelector("[data-row-id='c']")).toBeTruthy();
  });

  it("shift-range selects across a section boundary", async () => {
    const user = userEvent.setup();
    render(<SecHarness />);
    await user.click(screen.getByRole("checkbox", { name: "Select Item b" }));
    await user.keyboard("{Shift>}");
    await user.click(screen.getByRole("checkbox", { name: "Select Item c" }));
    await user.keyboard("{/Shift}");
    expect(screen.getByTestId("count").textContent).toBe("2");
  });

  it("visibleRowIds skips collapsed sections (controlled and list-owned)", () => {
    expect(visibleRowIds([{ ...secs[0], collapsed: true }, secs[1]])).toEqual(["c"]);
    expect(visibleRowIds(secs, new Set(["s2"]))).toEqual(["a", "b"]);
  });

  it("phone: a dash-only or empty text fact never folds in (`TTP00001`, never `TTP00001 · — · —`)", () => {
    mobile.value = true;
    const cols: FactColumn[] = [{ id: "tag", header: "Tag" }, { id: "last", header: "Last test" }, { id: "by", header: "By" }];
    const list: LineRowData[] = [
      { id: "t1", kind: "gear", title: "Sennheiser EW-DX", facts: { tag: { kind: "text", label: "TTP00001" }, last: { kind: "text", label: "—" }, by: { kind: "text", label: "" } } },
    ];
    render(<LineRowList rows={list} columns={cols} />);
    expect(screen.getByText("TTP00001")).toBeTruthy();
    expect(screen.queryByText(/TTP00001 ·/)).toBeNull();
  });

  it("phone: a Status column that repeats the row's status word does not fold in (the card's right edge says it)", () => {
    mobile.value = true;
    const cols: FactColumn[] = [{ id: "role", header: "Role" }, { id: "status", header: "Status" }];
    const list: LineRowData[] = [
      { id: "c1", kind: "gear", title: "Hanako Manning", status: { label: "Available", intent: "success" }, facts: { role: { kind: "text", label: "Rigger" }, status: { kind: "text", label: "Available" } } },
    ];
    render(<LineRowList rows={list} columns={cols} />);
    expect(screen.getAllByText("Available")).toHaveLength(1);
    expect(screen.getByText("Rigger")).toBeTruthy();
  });

  it("phone: a folded bare number takes its column's word (`2 open orders`, `1 open order`), never a lone `2`", () => {
    mobile.value = true;
    const cols: FactColumn[] = [{ id: "open", header: "Open orders", countNoun: "open order" }, { id: "due", header: "Due back" }, { id: "job", header: "Open jobs" }];
    const list: LineRowData[] = [
      { id: "s1", kind: "gear", title: "Factory Sound", facts: { open: { kind: "text", label: "2" }, due: { kind: "text", label: "8 Dec" } } },
      { id: "s2", kind: "gear", title: "Scene Change", facts: { open: { kind: "text", label: "1" } } },
      // A bare number in a column that is NOT a count (a job number) folds as it is: never `270901 open jobs`.
      { id: "s3", kind: "gear", title: "Rahul Ganguly", facts: { job: { kind: "text", label: "270901" } } },
    ];
    render(<LineRowList rows={list} columns={cols} />);
    expect(screen.getByText("2 open orders · 8 Dec")).toBeTruthy();
    expect(screen.getByText("1 open order")).toBeTruthy();
    expect(screen.getByText("270901")).toBeTruthy();
  });

  it("a head's phoneSubtitle prints only on a phone; desktop prints its own subtitle", () => {
    const list: LineRowListSection[] = [
      { section: { id: "g", title: "Foh rig", depth: 1, subtitle: "2 shown on docs", phoneSubtitle: "$2,400 less $600 · 2 shown on docs" }, rows: [rows[1]] },
    ];
    function H() {
      const selection = useRowSelection(visibleRowIds(list));
      return <LineRowList sections={list} columns={columns} selection={selection} />;
    }
    const { unmount } = render(<H />);
    expect(screen.getByText("2 shown on docs")).toBeTruthy();
    expect(screen.queryByText(/less \$600/)).toBeNull();
    unmount();
    mobile.value = true;
    render(<H />);
    expect(screen.getByText("$2,400 less $600 · 2 shown on docs")).toBeTruthy();
  });

  it("phone: a head's note and its subtitle are dot-joined (`Group · 16 · $2,400 less $600`), never run together", () => {
    mobile.value = true;
    const list: LineRowListSection[] = [
      { section: { id: "g", title: "16 CH EW", depth: 1, note: "16", phoneSubtitle: "$2,400 less $600" }, rows: [rows[1]] },
    ];
    function H() {
      const selection = useRowSelection(visibleRowIds(list));
      return <LineRowList sections={list} columns={columns} selection={selection} />;
    }
    render(<H />);
    const sub = screen.getByText("$2,400 less $600").parentElement!;
    expect(sub.textContent).toBe("16·$2,400 less $600");
  });

  it("headless sections render rows with no head; selectable:false rows get no box", () => {
    const list: LineRowListSection[] = [
      { section: { id: "s1", title: "Cat" }, rows: [rows[0]] },
      { section: { id: "s2", title: "Group", depth: 1 }, rows: [rows[1]] },
      { section: { id: "s3", title: "" }, headless: true, rows: [{ ...rows[2], selectable: false }] },
    ];
    function H() {
      const selection = useRowSelection(visibleRowIds(list));
      return <LineRowList sections={list} columns={columns} selection={selection} />;
    }
    render(<H />);
    expect(document.querySelectorAll("tr[data-section-id]")).toHaveLength(2);
    expect(document.querySelector("tr[data-section-id='s3']")).toBeNull();
    const order = Array.from(document.querySelectorAll("tr[data-row-id], tr[data-section-id]")).map(
      (e) => e.getAttribute("data-row-id") ?? e.getAttribute("data-section-id"),
    );
    expect(order).toEqual(["s1", "a", "s2", "b", "c"]);
    expect(screen.getByRole("checkbox", { name: "Select Moving head" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Select Fresnel" })).toBeNull();
  });

  it("selectable:false rows are excluded from visibleRowIds, shift-range and select-page", async () => {
    const list: LineRowListSection[] = [
      { section: { id: "s1", title: "Cat" }, rows: [rows[0], { ...rows[1], selectable: false }, rows[2]] },
    ];
    expect(visibleRowIds(list)).toEqual([rows[0].id, rows[2].id]);
    function H() {
      const selection = useRowSelection(visibleRowIds(list));
      return (
        <>
          <LineRowList sections={list} columns={columns} selection={selection} />
          <output data-testid="sel">{[...selection.selected].join(",")}</output>
        </>
      );
    }
    render(<H />);
    await userEvent.click(screen.getByRole("checkbox", { name: "Select page" }));
    expect(screen.getByTestId("sel").textContent).toBe([rows[0].id, rows[2].id].join(","));
  });

  it("phone: section heads and rows in one list, in order", () => {
    mobile.value = true;
    render(<SecHarness />);
    expect(document.querySelector("table")).toBeNull();
    const order = [...document.querySelectorAll("[data-section-id], [data-row-id]")].map((r) => r.getAttribute("data-section-id") ?? r.getAttribute("data-row-id"));
    expect(order).toEqual(["s1", "a", "b", "s2", "c"]);
  });
});

describe("LineRowList header, sort and leading props", () => {
  beforeEach(() => {
    mobile.value = false;
  });
  const sortable: FactColumn[] = [
    { id: "qty", header: "Qty", align: "end", sortKey: "qty" },
    { id: "price", header: "Price", align: "end" },
  ];

  it("defaults the first header to Item and renders a custom one", () => {
    const { rerender } = render(<LineRowList rows={rows} columns={columns} />);
    expect(screen.getByRole("columnheader", { name: "Item" })).toBeTruthy();
    rerender(<LineRowList rows={rows} columns={columns} itemHeader="Job" />);
    expect(screen.getByRole("columnheader", { name: "Job" })).toBeTruthy();
  });

  it("without onSort the headers are plain text with no aria-sort", () => {
    render(<LineRowList rows={rows} columns={sortable} itemSortKey="title" />);
    expect(screen.queryByRole("button", { name: /Qty/ })).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Qty" }).getAttribute("aria-sort")).toBeNull();
  });

  it("sortable headers call onSort and expose aria-sort", async () => {
    const user = userEvent.setup();
    const onSort = vi.fn();
    render(<LineRowList rows={rows} columns={sortable} itemHeader="Job" itemSortKey="title" sort={{ key: "qty", dir: "desc" }} onSort={onSort} />);
    expect(screen.getByRole("columnheader", { name: /Qty/ }).getAttribute("aria-sort")).toBe("descending");
    expect(screen.getByRole("columnheader", { name: /Job/ }).getAttribute("aria-sort")).toBe("none");
    expect(screen.getByRole("columnheader", { name: "Price" }).getAttribute("aria-sort")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Job/ }));
    expect(onSort).toHaveBeenCalledWith("title");
    await user.click(screen.getByRole("button", { name: /Qty/ }));
    expect(onSort).toHaveBeenLastCalledWith("qty");
  });

  it("renders the leading slot on desktop and phone", () => {
    const leading = (r: LineRowData) => <i data-testid={`lead-${r.id}`} />;
    const { unmount } = render(<LineRowList rows={rows} columns={columns} leading={leading} />);
    expect(screen.getByTestId("lead-a")).toBeTruthy();
    unmount();
    mobile.value = true;
    render(<LineRowList rows={rows} columns={columns} leading={leading} />);
    expect(screen.getByTestId("lead-b")).toBeTruthy();
  });
});

describe("selectable accessory children", () => {
  const withKids: LineRowListSection[] = [{
    section: { id: "s", title: "Case", count: 2 },
    rows: [
      {
        id: "p", kind: "gear", title: "Handheld", facts: { qty: { kind: "qty", value: 1 } },
        children: [
          { id: "acc1", kind: "accessory", title: "Battery", facts: {} },
          { id: "acc2", kind: "accessory", title: "Strap", facts: {}, selectable: false },
          { id: "k1", kind: "gear", title: "Clamp", facts: {} },
        ],
      },
      { id: "q", kind: "gear", title: "Par", facts: { qty: { kind: "qty", value: 1 } } },
    ],
  }];

  function Kids() {
    const selection = useRowSelection(visibleRowIds(withKids));
    return (
      <>
        <span data-testid="sel">{[...selection.selected].join(",")}</span>
        <LineRowList sections={withKids} columns={columns} selection={selection} />
      </>
    );
  }

  it("visibleRowIds lists selectable accessory children after their parent, and only those", () => {
    expect(visibleRowIds(withKids)).toEqual(["p", "acc1", "q"]);
  });

  it.each([false, true])("an expanded accessory child has its own checkbox; others do not (phone=%s)", async (phone) => {
    mobile.value = phone;
    render(<Kids />);
    await userEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(screen.getByRole("checkbox", { name: "Select Battery" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Select Strap" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Select Clamp" })).toBeNull();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Battery" }));
    expect(screen.getByTestId("sel").textContent).toBe("acc1");
  });

  it("a shift-range from the parent to the next row takes the accessory child between them", async () => {
    mobile.value = false;
    const user = userEvent.setup();
    render(<Kids />);
    await user.click(screen.getByRole("checkbox", { name: "Select Handheld" }));
    await user.keyboard("{Shift>}");
    await user.click(screen.getByRole("checkbox", { name: "Select Par" }));
    await user.keyboard("{/Shift}");
    expect(screen.getByTestId("sel").textContent).toBe("p,acc1,q");
  });
});

describe("LineRow: nesting and kind tags (prototype `tr.child`, `.tag-kit` / `.tag-grp`)", () => {
  const cat = { id: "cat", title: "Wireless Mics", selectState: "none" as const, onToggleSelect: vi.fn() };
  const grp = { id: "grp", title: "16 CH EW", depth: 1 as const, kindTag: { label: "Group · 2", tone: "blue" as const }, selectState: "none" as const, onToggleSelect: vi.fn() };
  const loose: LineRowData = {
    id: "kit", kind: "kit", title: "RF Kit", kindTag: { label: "Kit", tone: "amber" }, facts: {},
    children: [{ id: "kit-m", kind: "gear", title: "Receiver", facts: {} }],
  };
  const members: LineRowData[] = [
    { id: "m1", kind: "gear", title: "EW-DX SK", facts: {} },
    { id: "m2", kind: "gear", title: "EW-DX SKM", facts: {} },
  ];
  const sections: LineRowListSection[] = [
    { section: cat, rows: [loose] },
    { section: grp, rows: members },
  ];

  function Nested() {
    const selection = useRowSelection(visibleRowIds(sections));
    return <LineRowList sections={sections} columns={columns} selection={selection} dragHandle={() => <span data-testid="grip" />} />;
  }

  beforeEach(() => {
    mobile.value = false;
  });

  it("desktop: a group's members step in WITH their box (in the title cell, after a guide rail) and are quieter; a top-level line is not", () => {
    render(<Nested />);
    const member = document.querySelector("tr[data-row-id='m1']")!;
    expect(member.getAttribute("data-depth")).toBe("1");
    const [selectCell, titleCell] = member.querySelectorAll("td");
    // rail 1 hangs under the top-level box in the select column; the member's own box moves into its title cell
    expect(selectCell.querySelector("[data-nest-rail]")).not.toBeNull();
    expect(selectCell.querySelector("[role='checkbox']")).toBeNull();
    expect(titleCell.className).toContain("pl-5");
    expect(within(titleCell as HTMLElement).getByRole("checkbox", { name: "Select EW-DX SK" })).toBeTruthy();
    expect(within(member as HTMLElement).getByText("EW-DX SK").className).toContain("text-ink-2");
    const top = document.querySelector("tr[data-row-id='kit']")!;
    expect(top.hasAttribute("data-depth")).toBe(false);
    expect(top.querySelector("[data-nest-rail]")).toBeNull();
  });

  it("desktop: a kit member steps in under its kit with a rail; nothing to tick keeps a spacer so titles align", async () => {
    render(<Nested />);
    await userEvent.click(screen.getByRole("button", { name: "Expand" }));
    const child = document.querySelector("tr[data-child-row][data-depth='1']")!;
    expect(child.textContent).toContain("Receiver");
    expect(child.querySelector("[data-nest-rail]")).not.toBeNull();
    expect(child.querySelectorAll("td")[1].className).toContain("pl-5");
    expect(child.querySelector("[role='checkbox']")).toBeNull();
  });

  it("desktop: containers lead with their icon and read semibold; a category head is a band with a count pill", () => {
    render(<Nested />);
    expect(document.querySelector("tr[data-row-id='kit'] [data-container-icon='kit']")).not.toBeNull();
    expect(screen.getByText("RF Kit").className).toContain("font-semibold");
    expect(document.querySelector("tr[data-section-id='grp'] [data-container-icon='group']")).not.toBeNull();
    expect(document.querySelector("tr[data-section-id='cat']")!.className).toContain("bg-card");
    expect(document.querySelector("tr[data-section-id='grp']")!.className).not.toContain("bg-card");
  });

  it("desktop: a kit and a group carry different tinted kind tags", () => {
    render(<Nested />);
    expect(screen.getByText("Kit").getAttribute("data-kind-tag")).toBe("amber");
    expect(screen.getByText("Group · 2").getAttribute("data-kind-tag")).toBe("blue");
  });

  it("desktop: the header, category, group and row boxes all sit in the one 48px select column; the grip is in the title cell", () => {
    render(<Nested />);
    const cellOf = (name: string) => screen.getByRole("checkbox", { name }).parentElement!;
    expect(cellOf("Select page").className).toContain("w-12 pl-1 pr-0");
    expect(cellOf("Select RF Kit").className).toContain("w-12 pl-1 pr-0");
    expect(cellOf("Select all in Wireless Mics").className).toContain("w-12");
    expect(cellOf("Select all in 16 CH EW").className).toContain("w-12");
    const grip = document.querySelector("tr[data-row-id='kit'] [data-testid='grip']")!;
    expect(grip.closest("td")).toBe(document.querySelector("tr[data-row-id='kit']")!.querySelectorAll("td")[1]);
  });

  it("phone: a member card steps in with its box after a guide rail", () => {
    mobile.value = true;
    render(<Nested />);
    const card = document.querySelector("[data-row-id='m1']")!;
    expect(card.getAttribute("data-depth")).toBe("1");
    expect(card.querySelector("[data-nest-rail]")).not.toBeNull();
    expect(card.firstElementChild!.className).toContain("pl-10");
  });

  it("phone: a row's title keeps its line; the kind tag and flags lead the sub-line", () => {
    mobile.value = true;
    const row: LineRowData = {
      id: "sh", kind: "gear", title: "Digital Mixer", subtitle: "Allpro", facts: {},
      kindTag: { label: "Sub-hire", tone: "purple" },
      flags: [{ label: "Price hidden", tone: "neutral" }, { label: "Returned", tone: "success" }],
    };
    render(<LineRowList rows={[row]} columns={columns} />);
    const title = screen.getByText("Digital Mixer");
    const titleLine = title.closest("div")!;
    expect(titleLine.textContent).not.toContain("Sub-hire");
    expect(titleLine.textContent).not.toContain("Returned");
    const sub = titleLine.nextElementSibling!;
    expect(sub.textContent).toMatch(/^Sub-hire.*Price hidden.*Returned.*Allpro$/);
  });
});

describe("LineRow: one-line cells (status, money, qty, availability, tags); the item cell truncates", () => {
  beforeEach(() => {
    mobile.value = false;
  });

  it("a nowrap column keeps its cells on one line; figures and availability are one line anyway; the title cell fills and truncates", () => {
    const cols: FactColumn[] = [
      { id: "availability", header: "Availability", nowrap: true },
      { id: "tag", header: "Asset tag · case" },
      { id: "qty", header: "Qty", align: "end" },
    ];
    const row: LineRowData = {
      id: "r", kind: "gear", title: "A very long item name", facts: { availability: { kind: "availability", state: "ok", free: 0, of: 1 }, qty: { kind: "qty", value: 3 } },
      tagsCell: { tags: "TTP00016, TTP00017, TTP00018", cases: "Tactix Case" },
    };
    render(<LineRowList rows={[row]} columns={cols} />);
    const tds = document.querySelector("tr[data-row-id='r']")!.querySelectorAll("td");
    expect(tds[1].className).toContain("max-w-0");
    expect(tds[2].className).toContain("whitespace-nowrap");
    expect(screen.getByText("0 of 1 free").className).toContain("whitespace-nowrap");
    expect(screen.getByText("3").className).toContain("whitespace-nowrap");
    const tag = screen.getByTitle("TTP00016, TTP00017, TTP00018 · Tactix Case");
    expect(tag.className).toContain("truncate");
    expect(tag.className).toContain("min-w-40");
  });
});
