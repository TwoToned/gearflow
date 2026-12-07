// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mobile.value }));

import { LogisticsAdd, parseResultId, serviceAddResults } from "../add-service";

const tpl = [
  { id: "t1", type: "LABOUR" as const, title: "Rigging crew", isActive: true },
  { id: "t2", type: "DELIVERY" as const, title: "Old van run", isActive: false },
];

beforeEach(() => {
  mobile.value = false;
});

describe("serviceAddResults", () => {
  it("opens on every kind under Services, then active templates under Templates", () => {
    const r = serviceAddResults("", tpl);
    expect(r.filter((x) => x.section === "Services").map((x) => x.title)).toEqual([
      "Delivery", "Pickup", "Bump in", "Bump out", "Labour", "Client pick up", "Client drop off", "Misc",
    ]);
    expect(r.filter((x) => x.section === "Templates").map((x) => x.id)).toEqual(["tpl:t1"]);
    expect(r.some((x) => x.kind === "own")).toBe(false);
  });
  it("a typed name nothing matches exactly is offered as your own service", () => {
    const r = serviceAddResults("gen", tpl);
    expect(r.map((x) => x.title)).toEqual(['Add "gen" as your own service']);
    expect(parseResultId(r[0].id)).toEqual({ ownTitle: "gen" });
  });
  it("typing a kind or template name exactly offers no own row", () => {
    expect(serviceAddResults("delivery", tpl).map((x) => x.id)).toEqual(["type:DELIVERY"]);
    expect(serviceAddResults("Rigging crew", tpl).map((x) => x.id)).toEqual(["tpl:t1"]);
  });
  it("prints the day each kind lands on", () => {
    const r = serviceAddResults("pick", [], (t) => (t === "PICKUP" ? "Sat 14 Nov" : "Thu 12 Nov"));
    expect(r.find((x) => x.id === "type:PICKUP")?.detail).toBe("Sat 14 Nov");
  });
});

// The menu debounces its search (150 ms) and opens a Radix popover: give a loaded CI box room.
describe("LogisticsAdd", { timeout: 20_000 }, () => {
  it("desktop: Add opens the menu listing kinds with no typing, and a pick adds once and closes", async () => {
    const onAdd = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<div data-shortcut-scope="logistics"><LogisticsAdd templates={tpl} onAdd={onAdd} /></div>);
    await user.click(screen.getByRole("button", { name: /Add/ }));
    expect(await screen.findByText("Services", undefined, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText("Templates")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Kind" })).toBeNull();
    await user.click(await screen.findByRole("option", { name: /Bump in/ }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0][0].id).toBe("type:BUMP_IN");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
  });
  it("Enter on a typed name adds it as your own", async () => {
    const onAdd = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<LogisticsAdd templates={[]} onAdd={onAdd} />);
    await user.click(screen.getByRole("button", { name: /Add/ }));
    await user.type(await screen.findByRole("combobox"), "Generator run");
    await screen.findByRole("option", { name: /as your own service/ }, { timeout: 5000 });
    await user.keyboard("{Enter}");
    expect(onAdd.mock.calls[0][0].id).toBe("own:Generator run");
  });
  it("phone: the pinned Add service bar opens the same menu in a sheet", async () => {
    mobile.value = true;
    const { container } = render(<LogisticsAdd templates={[]} onAdd={vi.fn()} />);
    const button = screen.getByRole("button", { name: /Add service/ });
    expect(container.contains(button)).toBe(false);
    await userEvent.click(button);
    expect(await screen.findByText("Services", undefined, { timeout: 5000 })).toBeTruthy();
  });
});
