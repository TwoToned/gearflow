import { describe, it, expect } from "vitest";
import { buildKitActions } from "./kit";
import { rentalDatesLabel, rentalDayCount, rentalRangeLabel } from "@/lib/job-header";

const noop = () => {};

describe("buildKitActions on the kit's own page", () => {
  it("has no Open (it is open), and Delete… is the red last verb", () => {
    const spec = buildKitActions("KIT-04", { onEdit: noop, onDuplicate: noop, onDelete: noop });
    expect(spec.items.map((i) => i.key)).toEqual(["edit", "duplicate", "delete"]);
    expect(spec.items.at(-1)).toMatchObject({ danger: true, group: "danger" });
  });

  it("the list keeps its Open, and a verb with no handler is absent", () => {
    expect(buildKitActions("KIT-04", { onOpen: noop }).items.map((i) => i.key)).toEqual(["open"]);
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
