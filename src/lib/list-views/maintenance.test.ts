import { describe, expect, it, vi } from "vitest";

import { buildMaintenanceActions, buildMaintenancePageMenu } from "@/lib/row-actions/maintenance";
import { defaultListState } from "@/lib/list-url-state";
import { MAINTENANCE_SPEC, dueView, maintenanceBuiltInViews, maintenanceQueryArgs, maintenanceRowOf, maintenanceViewCsv, resultSuffix, type MaintenanceSource } from "./maintenance";

const NOW = new Date(2026, 10, 30, 12, 0).getTime();
const DAY = 86_400_000;
const rec = (over: Partial<MaintenanceSource> = {}): MaintenanceSource => ({
  id: "m1",
  title: "Replace lamp",
  type: "REPAIR",
  status: "AWAITING_PARTS",
  result: null,
  overdue: false,
  scheduledDate: NOW + 5 * DAY,
  completedDate: null,
  tags: [],
  reportedBy: null,
  assignedTo: "Bob",
  assets: [{ id: "a1", assetTag: "HZ-1", model: "Hazer" }],
  ...over,
});

describe("maintenance list view", () => {
  it("the Due cell: red `Nd overdue`, bold `Today`, muted `Done <date>`, the date otherwise, a dash with none", () => {
    expect(dueView(rec({ overdue: true, scheduledDate: NOW - 7 * DAY }), NOW)).toEqual({ label: "7d overdue", tone: "error" });
    expect(dueView(rec({ scheduledDate: NOW }), NOW)).toEqual({ label: "Today", tone: "neutral", bold: true });
    expect(dueView(rec({ status: "COMPLETED", completedDate: NOW - DAY }), NOW)).toMatchObject({ tone: "neutral" });
    expect(dueView(rec({ status: "COMPLETED", completedDate: NOW - DAY }), NOW).label.startsWith("Done ")).toBe(true);
    expect(dueView(rec({ scheduledDate: null }), NOW).label).toBe("—");
  });

  it("an overdue job keeps its OWN status word (the red lives in the Due cell)", () => {
    const row = maintenanceRowOf(rec({ overdue: true, scheduledDate: NOW - 2 * DAY }), undefined, NOW);
    expect(row.status).toMatchObject({ label: "Awaiting parts" });
    expect(row.facts.due).toEqual({ kind: "text", label: "2d overdue" });
  });

  it("the result prints under the status as `pass` / `fail`", () => {
    expect(resultSuffix(rec({ result: "FAIL" }))).toBe("fail");
    expect(resultSuffix(rec())).toBeUndefined();
  });

  it("the Assigned word maps to assignedToIdIn; Mine and Awaiting parts are shipped views", () => {
    expect(maintenanceQueryArgs({ ...defaultListState(MAINTENANCE_SPEC), filters: { assigned: ["u1"] } }, NOW).assignedToIdIn).toEqual(["u1"]);
    expect(maintenanceBuiltInViews("u1").map((v) => v.name)).toEqual(["Mine", "Awaiting parts"]);
    expect(maintenanceBuiltInViews(undefined).map((v) => v.name)).toEqual(["Awaiting parts"]);
    expect(maintenanceBuiltInViews("u1")[0].query).toContain("assigned=u1");
  });

  it("the CSV carries Cost only when the server sent it", () => {
    expect(maintenanceViewCsv([rec()], false).split("\n")[0]).not.toContain("Cost");
    expect(maintenanceViewCsv([rec({ cost: 120 })], true).split("\n")[0]).toContain("Cost");
  });
});

describe("maintenance row menu", () => {
  it("offers Asset <tag> after Edit, and the page menu offers Export this view; omitted handlers are absent", () => {
    const keys = buildMaintenanceActions({ title: "x", onOpen: vi.fn(), onEdit: vi.fn(), asset: { tag: "HZ-1", onOpen: vi.fn() } }).items.map((i) => i.key);
    expect(keys).toEqual(["open", "edit", "asset"]);
    expect(buildMaintenanceActions({ title: "x", onOpen: vi.fn() }).items.map((i) => i.key)).toEqual(["open"]);
    expect(buildMaintenancePageMenu({ onExport: vi.fn() }).items.map((i) => i.key)).toEqual(["export"]);
  });
});
