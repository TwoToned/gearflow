import { describe, expect, it, vi } from "vitest";

import { buildKitActions, buildKitBulkActions } from "./kit";
import { rentalDatesLabel, rentalDayCount, rentalRangeLabel } from "@/lib/job-header";

const keys = (spec: { items: { key: string }[] }) => spec.items.map((i) => i.key);
const noop = () => {};

describe("buildKitActions on the kit's own page", () => {
  it("has no Open (it is open), and Delete… is the red last verb", () => {
    const spec = buildKitActions("KIT-04", { onEdit: noop, onDuplicate: noop, onDelete: noop });
    expect(spec.items.map((i) => i.key)).toEqual(["edit", "duplicate", "delete"]);
    expect(spec.items.at(-1)).toMatchObject({ danger: true, group: "danger" });
  });
});

describe("the job phone identity line's dates", () => {
  it("the range alone drops the day count the page header keeps", () => {
    expect(rentalRangeLabel("2026-11-12", "2026-11-14")).not.toMatch(/day/);
    expect(rentalDatesLabel("2026-11-12", "2026-11-14")).toMatch(/· 3 days$/);
    expect(rentalDayCount("2026-11-12", "2026-11-14")).toBe(3);
    expect(rentalRangeLabel(null, null)).toBeNull();
  });
});

describe("buildKitActions (list row)", () => {
  const all = {
    onOpen: vi.fn(),
    onEdit: vi.fn(),
    job: { number: "2341", onOpen: vi.fn() },
    onDuplicate: vi.fn(),
    onPrintList: vi.fn(),
    onMarkComplete: vi.fn(),
    onForceReturn: vi.fn(),
    onArchive: vi.fn(),
    onReinstate: vi.fn(),
  };

  it("offers Job #n and Print list, with Archive… last, red and confirmed", () => {
    const spec = buildKitActions("K-1", all);
    expect(keys(spec)).toEqual(["open", "edit", "job", "duplicate", "print-list", "mark-complete", "reinstate", "force-return", "archive"]);
    expect(spec.items.find((i) => i.key === "job")!.label).toBe("Job #2341");
    const archive = spec.items.at(-1)!;
    expect(archive.danger).toBe(true);
    expect(archive.confirm?.confirmLabel).toBe("Archive kit");
  });

  it("an omitted handler is absent, never disabled", () => {
    expect(keys(buildKitActions("K-1", { onOpen: vi.fn() }))).toEqual(["open"]);
    expect(keys(buildKitActions("K-1", { onOpen: vi.fn(), onReinstate: vi.fn() }))).toEqual(["open", "reinstate"]);
  });
});

describe("buildKitBulkActions", () => {
  it("Print list, Force return n (only when a selected kit is out), then Archive last (red, confirmed)", () => {
    const actions = buildKitBulkActions({ onPrintList: vi.fn(), forceReturnCount: 1, onForceReturn: vi.fn(), onArchive: vi.fn() });
    expect(actions.map((a) => a.key)).toEqual(["print-list", "force-return", "archive"]);
    expect(actions.at(-1)!.danger).toBe(true);
    expect(actions.at(-1)!.confirm?.confirmLabel).toBe("Archive kits");
    expect(buildKitBulkActions({ onPrintList: vi.fn(), forceReturnCount: 0, onForceReturn: vi.fn() }).map((a) => a.key)).toEqual(["print-list"]);
  });
});
