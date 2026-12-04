import { describe, expect, it, vi } from "vitest";

import { GEAR_LISTS, gearListSwitchMenu } from "./gear-lists";

describe("gearListSwitchMenu", () => {
  it("lists every other gear list, never the current one, each a route", () => {
    const push = vi.fn();
    const menu = gearListSwitchMenu("kits", push);
    expect(menu.items.map((i) => i.key)).toEqual(GEAR_LISTS.filter((l) => l.key !== "kits").map((l) => l.key));
    menu.items.find((i) => i.key === "models")!.onSelect();
    expect(push).toHaveBeenCalledWith("/assets/models");
  });
});
