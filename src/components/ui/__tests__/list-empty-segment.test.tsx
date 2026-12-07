// @vitest-environment jsdom
// UX sweep 6: an empty segment while All has rows says `Nothing in Expired` and offers `Show all quotes`,
// never the first-run `No quotes yet` (which reads as if the list were empty).
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ListEmpty, emptySegmentOf, type ListSegment } from "@/components/ui/list-page-parts";

const segs = (expired: number | undefined, all: number | undefined): ListSegment[] => [
  { key: "all", label: "All", count: all },
  { key: "expired", label: "Expired", count: expired },
];

describe("emptySegmentOf", () => {
  it("only for a non-All segment counted at 0 while All has rows", () => {
    const show = vi.fn();
    expect(emptySegmentOf(segs(0, 25), "expired", show)).toEqual({ label: "Expired", onShowAll: show });
    expect(emptySegmentOf(segs(0, 0), "expired", show)).toBeUndefined(); // truly nothing: first-run copy
    expect(emptySegmentOf(segs(undefined, 25), "expired", show)).toBeUndefined(); // still loading
    expect(emptySegmentOf(segs(0, 25), "all", show)).toBeUndefined();
    expect(emptySegmentOf([{ key: "open", label: "Open", count: 0 }], "open", show)).toBeUndefined(); // no All
  });
});

describe("ListEmpty with an empty segment", () => {
  const none = { title: "No quotes yet" };

  it("names the segment and its button goes to All", () => {
    const onShowAll = vi.fn();
    render(<ListEmpty filtered={false} none={none} onClear={vi.fn()} noun="quotes" emptySegment={{ label: "Expired", onShowAll }} />);
    expect(screen.getByText("Nothing in Expired")).toBeTruthy();
    expect(screen.queryByText("No quotes yet")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show all quotes" }));
    expect(onShowAll).toHaveBeenCalledOnce();
  });

  it("a search or filter still says nothing matches; a segment's own copy still wins", () => {
    const seg = { label: "Expired", onShowAll: vi.fn() };
    const { rerender } = render(<ListEmpty filtered none={none} onClear={vi.fn()} noun="quotes" emptySegment={seg} />);
    expect(screen.getByText("No quotes match that")).toBeTruthy();
    rerender(<ListEmpty filtered={false} none={none} onClear={vi.fn()} noun="quotes" emptySegment={seg} segmentCopy={{ title: "Nothing is out" }} />);
    expect(screen.getByText("Nothing is out")).toBeTruthy();
  });
});
