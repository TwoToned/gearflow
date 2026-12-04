// @vitest-environment node
import { describe, expect, test } from "vitest";
import { crewCellModel, dayChargeTotal, matchesQuery, rateText, type LogisticsService } from "@/lib/logistics-model";
import { crewActions } from "@/lib/row-actions/crew";

const asg = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id, status, crewMember: { id: `m-${id}`, firstName: "Dev", lastName: id.toUpperCase(), image: null }, ...over,
});
const svc = (o: Partial<LogisticsService> = {}): LogisticsService => ({
  id: "s1", type: "BUMP_IN", title: "Bump in", date: "2026-11-11T00:00:00.000Z", endDate: null, startTime: "08:00", endTime: "12:00",
  scheduledTime: null, status: "CONFIRMED", address: "1 Pitt St", latitude: null, longitude: null, vehicleDescription: null,
  lineTotal: 600, costTotal: 380, crewCountRequired: 4, crewRole: { id: "r", name: "Rigger", color: "#2563eb" },
  crewAssignments: [asg("a", "CONFIRMED"), asg("b", "PENDING"), asg("c", "DECLINED"), asg("d", "OFFERED")],
  ...o,
} as LogisticsService);

describe("rateText", () => {
  test("rate with its unit; absent when pay is withheld or nothing resolved, never $0", () => {
    expect(rateText({ resolvedRate: 450, resolvedRateType: "DAILY" })).toBe("$450/day");
    expect(rateText({ resolvedRate: 55.5, resolvedRateType: "HOURLY" })).toBe("$55.50/hr");
    expect(rateText({ resolvedRate: 300, resolvedRateType: "FLAT" })).toBe("$300 flat");
    expect(rateText({ resolvedRateType: "DAILY" })).toBeNull(); // stripped below the pay line
    expect(rateText({ resolvedRate: 0, resolvedRateType: "DAILY" })).toBeNull();
  });
});

describe("crewCellModel", () => {
  test("role, who is still on it (declined drop off), the count and the gaps", () => {
    const m = crewCellModel(svc());
    expect(m.role).toEqual({ name: "Rigger", color: "#2563eb" });
    expect(m.people.map((p) => p.id)).toEqual(["a", "b", "d"]);
    // Pending and offered calls fill the call (`isFilledAssignmentStatus`); only declined drops off.
    expect(m.count).toBe("3 of 4");
    expect(m.needed).toBe(1);
    expect(m.toOffer).toBe(1);
  });
  test("no stated need and nobody on it reads `no crew`", () => {
    expect(crewCellModel(svc({ crewCountRequired: null, crewAssignments: [] })).count).toBe("no crew");
  });
});

describe("toolbar search and day total", () => {
  test("matches the title, the address, a type word or a person on the crew", () => {
    expect(matchesQuery(svc(), "pitt")).toBe(true);
    expect(matchesQuery(svc(), "rigger")).toBe(true);
    expect(matchesQuery(svc(), "dev b")).toBe(true);
    expect(matchesQuery(svc(), "bump")).toBe(true);
    expect(matchesQuery(svc(), "zzz")).toBe(false);
    expect(matchesQuery(svc(), "  ")).toBe(true);
  });
  test("day charge is the quote's figure, skips cancelled, and is blank (never $0) when nothing is priced", () => {
    expect(dayChargeTotal([svc(), svc({ lineTotal: 100 }), svc({ lineTotal: 999, status: "CANCELLED" })])).toBe(700);
    expect(dayChargeTotal([svc({ lineTotal: null })])).toBeNull();
  });
});

describe("crewActions: the offer verb reads the one crew-call table", () => {
  const ctx = { onSendOffer: () => {}, onEdit: () => {}, onSetStatus: () => {}, onRemove: () => {} };
  const keys = (status: string) => crewActions({ id: "a", name: "Dev A", status }, ctx).items.map((i) => i.key);
  test("PENDING sends, OFFERED resends, everything else has no offer verb", () => {
    expect(keys("PENDING")).toContain("send-offer");
    expect(keys("OFFERED")).toContain("send-offer");
    expect(keys("ACCEPTED")).not.toContain("send-offer");
    expect(keys("CONFIRMED")).not.toContain("send-offer");
    const resend = crewActions({ id: "a", name: "Dev A", status: "OFFERED" }, ctx).items.find((i) => i.key === "send-offer");
    expect(resend?.label).toBe("Resend offer");
  });
  test("removal is last, red, and confirmed", () => {
    const items = crewActions({ id: "a", name: "Dev A", status: "PENDING" }, ctx).items;
    expect(items[items.length - 1]).toMatchObject({ key: "remove", label: "Remove from this job", danger: true });
    expect(items[items.length - 1].confirm).toBeDefined();
  });
});
