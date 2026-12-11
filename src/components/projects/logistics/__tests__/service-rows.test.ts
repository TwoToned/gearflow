import { describe, expect, test } from "vitest";
import type { LogisticsService } from "@/lib/logistics-model";
import { logisticsCostView, logisticsTotalLines, whereLine } from "../service-rows";

const svc = (o: Partial<LogisticsService> = {}): LogisticsService => ({
  id: "s1", type: "DELIVERY", title: "Delivery", date: "2026-11-11T00:00:00.000Z", endDate: null, startTime: "06:00",
  endTime: "09:00", scheduledTime: "07:00", status: "CONFIRMED", address: "1 Pitt St", latitude: null, longitude: null,
  vehicleDescription: "Truck ABC-123", lineTotal: null, costTotal: null, crewCountRequired: 2, crewRole: { id: "r", name: "Driver", color: null },
  crewAssignments: [{ id: "a1", status: "CONFIRMED", estimatedCost: 300, crewMember: { id: "m", firstName: "Dev", lastName: "K", image: null } }],
  ...o,
});

describe("the tab's money and cost view", () => {
  test("no job-level cost total: no Cost or Margin line (never a $0, never a back-solved margin)", () => {
    expect(logisticsTotalLines({ serviceCount: 1, onDocumentsTotal: 900 }, true).map((l) => l.label)).toEqual(["On quote"]);
    expect(logisticsTotalLines({ serviceCount: 1, onDocumentsTotal: 900, internalTotal: 400 }, true).map((l) => l.label)).toEqual(["On quote", "Cost", "Margin"]);
    expect(logisticsTotalLines({ serviceCount: 1, onDocumentsTotal: 0 }, false)).toEqual([{ label: "On quote", amount: null }]);
    expect(logisticsTotalLines({ serviceCount: 0, onDocumentsTotal: 0 }, true)).toEqual([]);
  });

  test("logisticsCostView follows what the server sent: a member with job cost gets Show cost and the headline cost, never the row cost", () => {
    const { costTotal: _c, ...noCost } = svc({ lineTotal: 900, costTotal: 400 });
    void _c;
    const memberRows = [noCost as LogisticsService];
    // A member with invoice:read: the summary carries the job-level cost, the rows don't carry their own.
    expect(logisticsCostView({ internalTotal: 400 }, memberRows, true)).toEqual({ canSeeCost: true, footer: true, rows: false });
    expect(logisticsCostView({ internalTotal: 400 }, memberRows, false)).toEqual({ canSeeCost: true, footer: false, rows: false });
    // No job cost and no pay (a noFinancials key, a role without invoice:read): nothing to toggle.
    expect(logisticsCostView({}, memberRows, true)).toEqual({ canSeeCost: false, footer: false, rows: false });
    expect(logisticsCostView(undefined, memberRows, true)).toEqual({ canSeeCost: false, footer: false, rows: false });
    // A manager: both.
    expect(logisticsCostView({ internalTotal: 400 }, [svc({ costTotal: 400 })], true)).toEqual({ canSeeCost: true, footer: true, rows: true });
  });

  test("the print runsheet's where-line", () => {
    expect(whereLine(svc())).toBe("1 Pitt St · drop 07:00 · Truck ABC-123");
    expect(whereLine(svc(), { truck: false })).toBe("1 Pitt St · Truck ABC-123");
    expect(whereLine(svc({ address: null, scheduledTime: null, vehicleDescription: null, numberOfTrips: 3 }))).toBe("3 trips");
  });
});
