import { describe, expect, it, vi } from "vitest";

import { billableServices, buildServicesSection } from "./equipment-services-section";

const svc = (over: Partial<{ id: string; title: string; status: string; lineTotal: number | null }> = {}) => ({
  id: "s1", title: "Crew call", type: "LABOUR", status: "PLANNED", lineTotal: 400, ...over,
});
const ctx = () => ({ collapsed: false, onCollapsedChange: vi.fn(), onOpenLogistics: vi.fn() });

describe("Services on documents section", () => {
  it("only billable services: a charge, not cancelled", () => {
    expect(billableServices([svc(), svc({ id: "s2", lineTotal: 0 }), svc({ id: "s3", status: "CANCELLED" }), svc({ id: "s4", lineTotal: null })])).toHaveLength(1);
  });

  it("is absent with nothing billable", () => {
    expect(buildServicesSection([svc({ lineTotal: 0 })], ctx())).toBeNull();
    expect(buildServicesSection(undefined, ctx())).toBeNull();
  });

  it("derives the subtotal from its rows, shows no cost, and links to Logistics", () => {
    const c = ctx();
    const s = buildServicesSection([svc(), svc({ id: "s2", title: "Transport", lineTotal: 150 })], c)!;
    expect(s.section.amount).toBe(550);
    expect(s.section.count).toBe(2);
    expect(s.rows.every((r) => r.selectable === false && !("cost" in r.facts))).toBe(true);
    s.section.menu!.items[0].onSelect();
    expect(c.onOpenLogistics).toHaveBeenCalled();
  });

  it("names a service's type once, in plain words, never as mono tags", () => {
    const s = buildServicesSection([svc(), svc({ id: "s2", title: "Labour" })], ctx())!;
    expect(s.rows.map((r) => [r.title, r.subtitle])).toEqual([["Crew call", "Labour"], ["Labour", undefined]]);
    expect(s.rows.every((r) => r.tags == null)).toBe(true);
  });
});
