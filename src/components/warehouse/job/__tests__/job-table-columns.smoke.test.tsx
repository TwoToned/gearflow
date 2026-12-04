// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import { JobTable, jobRowIds } from "@/components/warehouse/job/job-table";
import type { JobSection } from "@/lib/warehouse-job-rows";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

const scan = vi.fn();
const unpack = vi.fn();
const sections: JobSection[] = [
  { key: "c1", section: { id: "c1", title: "LX-04", count: 1 }, rows: [
    {
      id: "a", kind: "gear", title: "SM58", subtitle: "3 serialised · accessories 1 of 2 packed",
      facts: { qty: { kind: "qty", value: 3 } },
      status: { label: "Prepped", intent: "info" },
      statusFlags: [{ label: "1 damaged", tone: "error" }],
      tagsCell: { tags: "SK-0001 … SK-0003", cases: "LX-04" },
      tags: ["SK-0001"],
      chips: [{ id: "u1", label: "SK-0001", note: "LX-04", intent: "info", onSelect: scan }],
      menu: { items: [{ key: "unpack", label: "Unpack · back to pick", group: "organise", onSelect: unpack }] },
    },
  ] },
];

function Harness() {
  const selection = useRowSelection(jobRowIds(sections));
  return <JobTable sections={sections} selection={selection} />;
}

describe("JobTable columns, chips and row menu", () => {
  it("draws the tag·case, Qty and Status columns with the red chip in place of the stage word", () => {
    render(<Harness />);
    expect(screen.getByText("Asset tag · case")).toBeTruthy();
    expect(screen.getByText("Status")).toBeTruthy();
    expect(screen.getByText("1 damaged")).toBeTruthy();
    expect(screen.queryByText("Prepped")).toBeNull();
    expect(screen.getByText("3 serialised · accessories 1 of 2 packed")).toBeTruthy();
  });
  it("expanding shows unit chips; a click scans that tag", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Expand" }));
    await userEvent.click(screen.getByRole("button", { name: /SK-0001\s*· LX-04/ }));
    expect(scan).toHaveBeenCalled();
  });
  it("the row ⋯ opens and its verb runs", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "SM58 actions" }));
    await userEvent.click(await screen.findByText("Unpack · back to pick"));
    expect(unpack).toHaveBeenCalled();
  });
});
