import { describe, it, expect } from "vitest";

import type { CategoryData, GroupData, LineItemData, SubHireGroupData } from "./equipment-row-types";
import { marginPercent, summarizeBucket, summarizeJob } from "./equipment-summary";

const line = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, description: id, quantity: 1, unitPrice: 10, lineTotal: 10, type: "EQUIPMENT", modelId: "m", ...over }) as unknown as LineItemData;
const group = (id: string, over: Record<string, unknown> = {}, items: LineItemData[] = []) =>
  ({ id, title: id, quantity: 1, price: 100, discount: null, lineItems: items, ...over }) as unknown as GroupData;
const subHire = (id: string, charge: unknown, cost: unknown) =>
  ({ id, title: id, quantity: 1, charge, cost, subHire: { id: "s", orderNumber: "SH-1", status: "DRAFT" } }) as unknown as SubHireGroupData;

describe("summarizeBucket (the category head's and footer's derived figures)", () => {
  it("sums stored line totals, skips optional lines, and prices a group at its bundle less its discount", () => {
    const s = summarizeBucket([line("a"), line("b", { isOptional: true })], [group("g", { price: 100, quantity: 2, discount: 30 })], [], {});
    expect(s.amount).toBe(10 + 170);
    expect(s.lines).toBe(3);
  });

  it("a group's members are never added on top of its bundle", () => {
    const s = summarizeBucket([], [group("g", { price: 100 }, [line("m1"), line("m2")])], [], {});
    expect(s.amount).toBe(100);
  });

  it("an unpriced group bills only its custom extras (the recalc rule)", () => {
    const extra = line("x", { isCustomItem: true, lineTotal: 40 });
    expect(summarizeBucket([], [group("g", { price: null }, [line("m1"), extra])], [], {}).amount).toBe(40);
    expect(summarizeBucket([], [group("g", { price: null }, [line("m1")])], [], {}).amount).toBeNull();
  });

  it("a member charged as an extra bills its own total beside a priced bundle; a stale flag outside a group changes nothing", () => {
    const extra = line("x", { chargeAsExtra: true, lineTotal: 40 });
    expect(summarizeBucket([], [group("g", { price: 100 }, [line("m1"), extra])], [], {}).amount).toBe(140);
    expect(summarizeBucket([extra], [], [], {}).amount).toBe(40);
    // an unpriced group's custom item bills once, flagged or not
    const custom = line("c", { isCustomItem: true, chargeAsExtra: true, lineTotal: 25 });
    expect(summarizeBucket([], [group("g", { price: null }, [custom])], [], {}).amount).toBe(25);
  });

  it("nothing priced is BLANK, not $0", () => {
    expect(summarizeBucket([line("u", { unitPrice: null, lineTotal: null })], [], [], {}).amount).toBeNull();
  });

  it("counts short units and short lines (members of a group included) and unpriced lines and groups", () => {
    const over = { a: { overBy: 2 }, m1: { overBy: 1 } } as never;
    const s = summarizeBucket(
      [line("a"), line("u", { unitPrice: null, lineTotal: null })],
      [group("g", { price: null }, [line("m1"), line("m2", { unitPrice: null })])],
      [],
      over,
    );
    expect(s.shortUnits).toBe(3);
    expect(s.shortLines).toBe(2);
    // the blank loose line and the priceless group; a group member is priced by the bundle, never counted
    expect(s.unpriced).toBe(2);
  });

  it("`n short` is hard (red) only when a hard conflict is in it; pencilled-only stays orange", () => {
    const pencilled = { a: { overBy: 1, hardOverBy: 0 } } as never;
    expect(summarizeBucket([line("a")], [], [], pencilled).shortHard).toBe(false);
    const mixed = { a: { overBy: 1, hardOverBy: 0 }, b: { overBy: 2, hardOverBy: 2 } } as never;
    expect(summarizeBucket([line("a"), line("b")], [], [], mixed).shortHard).toBe(true);
  });

  it("sub-hire: the charge joins the amount; the cost only counts when the server sent every one", () => {
    const some = summarizeBucket([], [], [subHire("s1", 300, 200), subHire("s2", 100, 60)], {});
    expect(some.amount).toBe(400);
    expect(some.subHireCharge).toBe(400);
    expect(some.subHireCost).toBe(260);
    const redacted = summarizeBucket([], [], [subHire("s1", 300, 200), subHire("s2", 100, null)], {});
    expect(redacted.subHireCharge).toBe(400);
    expect(redacted.subHireCost).toBeNull();
  });

  it("a sub-hire line is never counted short against our own stock", () => {
    const over = { a: { overBy: 5 } } as never;
    expect(summarizeBucket([line("a", { subHireId: "s" })], [], [], over).shortUnits).toBe(0);
  });
});

describe("summarizeJob", () => {
  it("adds every category and the uncategorised bucket; cost stays unknown if any bucket lacks it", () => {
    const c1 = { id: "c1", name: "A", groups: [], lineItems: [line("a")], subHireGroupTargets: [subHire("s1", 100, 50)] } as unknown as CategoryData;
    const c2 = { id: "c2", name: "B", groups: [], lineItems: [line("b")] } as unknown as CategoryData;
    const s = summarizeJob({ categories: [c1, c2], uncategorizedItems: [line("u")], orphanProjectGroups: [], orphanSubHireGroups: [], overbookedMap: {} });
    expect(s.lines).toBe(4);
    expect(s.amount).toBe(130);
    expect(s.subHireCharge).toBe(100);
    expect(s.subHireCost).toBe(50);
    const hidden = summarizeJob({
      categories: [c1],
      uncategorizedItems: [],
      orphanProjectGroups: [],
      orphanSubHireGroups: [subHire("s2", 10, null)],
      overbookedMap: {},
    });
    expect(hidden.subHireCost).toBeNull();
  });

  it("margin percent needs a positive charge and a known cost", () => {
    expect(marginPercent(400, 260)).toBe(35);
    expect(marginPercent(400, null)).toBeNull();
    expect(marginPercent(0, 10)).toBeNull();
    expect(marginPercent(null, 10)).toBeNull();
  });
});

describe("Internal rows (a count, never money)", () => {
  it("excludes an internal line from the amount and `unpriced`, and counts it", () => {
    const s = summarizeBucket([line("a"), line("i", { internal: true, lineTotal: 500 }), line("u", { internal: true, unitPrice: null, lineTotal: null })], [], [], {});
    expect(s.amount).toBe(10);
    expect(s.unpriced).toBe(0);
    expect(s.internal).toBe(2);
    expect(s.lines).toBe(3);
  });

  it("an internal group bills nothing, is never unpriced, and counts its members", () => {
    const g = group("g", { internal: true, price: null }, [line("m1", { internal: true }), line("m2", { internal: true })]);
    const s = summarizeBucket([], [g], [], {});
    expect(s.amount).toBeNull();
    expect(s.unpriced).toBe(0);
    expect(s.internal).toBe(2);
  });

  it("an internal member of a billable group is not charged as an extra", () => {
    const m = line("x", { chargeAsExtra: true, internal: true, lineTotal: 40 });
    expect(summarizeBucket([], [group("g", { price: 100 }, [m])], [], {}).amount).toBe(100);
  });

  it("summarizeJob sums the count across categories", () => {
    const c = { id: "c", name: "c", sortOrder: 0, groups: [], lineItems: [line("i", { internal: true })] } as unknown as CategoryData;
    const s = summarizeJob({ categories: [c], uncategorizedItems: [line("j", { internal: true })], orphanProjectGroups: [], orphanSubHireGroups: [], overbookedMap: {} });
    expect(s.internal).toBe(2);
  });
});
