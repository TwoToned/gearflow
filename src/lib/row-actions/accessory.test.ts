import { describe, it, expect, vi } from "vitest";

import { buildAccessoryRowActions } from "./accessory";

const row = { title: "Spare batteries", tier: "DEFAULT" as const, planDriven: true, needsReason: false };
const cases = [{ id: "c1", label: "LX-04" }, { id: "c2", label: "LX-05", sealed: true }, { id: "c3", label: "LX-06" }];
const plan = (ctx: object) => buildAccessoryRowActions(row, ctx).items.find((i) => i.key === "plan-into");

describe("accessory row Packs into…", () => {
  it("lists the open cases only (never a sealed one) and picking one plans exactly that case", () => {
    const onPlanInto = vi.fn();
    const item = plan({ cases, onPlanInto });
    expect(item?.children?.map((c) => c.label)).toEqual(["LX-04", "LX-06"]);
    item?.children?.[0].onSelect();
    expect(onPlanInto).toHaveBeenCalledWith({ id: "c1", label: "LX-04" });
  });

  it("offers Unplanned and hides the current case once it is planned", () => {
    const onPlanInto = vi.fn();
    const item = plan({ cases, plannedCaseId: "c1", onPlanInto });
    expect(item?.children?.map((c) => c.label)).toEqual(["LX-06", "Unplanned"]);
    item?.children?.[1].onSelect();
    expect(onPlanInto).toHaveBeenCalledWith(null);
  });

  it("is absent without the handler, and with nothing to plan into", () => {
    expect(plan({ cases })).toBeUndefined();
    expect(plan({ cases: [], onPlanInto: vi.fn() })).toBeUndefined();
    expect(plan({ cases: [{ id: "c2", label: "LX-05", sealed: true }], onPlanInto: vi.fn() })).toBeUndefined();
  });
});
