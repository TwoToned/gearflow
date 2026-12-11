// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

import { CardFigure, CardFold, CardHeadline, CardLabel, NoticeCard, RecordCard } from "@/components/ui/record-cards/card";
import { ChecksCard, type CheckRowData } from "@/components/ui/record-cards/checks";
import { FactCard, FactGrid } from "@/components/ui/record-cards/facts";
import { StageStrip } from "@/components/ui/record-cards/stage-strip";

/**
 * The record-card kit renders its pieces at the kit's scale (DESIGN.md "Record cards, one size smaller"): the
 * headline and figure use the two kit tokens, never `t-display`; cards are 1px, never `border-2`.
 */
describe("record-card kit", () => {
  it("a lead card names itself and carries the headline and figure tokens", () => {
    render(
      <RecordCard tone="lead" aria-label="Where this asset is">
        <CardLabel>Now</CardLabel>
        <CardHeadline>Out on Active End Of Year Concert</CardHeadline>
        <CardFigure>$337.15</CardFigure>
      </RecordCard>,
    );
    const card = screen.getByRole("region", { name: "Where this asset is" });
    expect(card.className).toContain("border");
    expect(card.className).not.toContain("border-2");
    expect(screen.getByRole("heading", { name: "Out on Active End Of Year Concert" }).className).toContain("t-card-headline");
    expect(screen.getByText("$337.15").parentElement?.className).toContain("t-card-figure");
  });

  it("the checks card lists failing rows with their fix, and folds the clear ones", () => {
    const fix = vi.fn();
    const rows: CheckRowData[] = [
      { id: "out", severity: "warning", title: "Out, 6 days overdue", actionLabel: "History", onAction: fix },
      { id: "tt", severity: "unknown", title: "Test & tag not checked", detail: "never tested" },
      { id: "a", severity: "blocking", title: "A" },
      { id: "b", severity: "warning", title: "B" },
      { id: "ok1", severity: "pass", title: "No double bookings" },
      { id: "ok2", severity: "pass", title: "No open repairs" },
    ];
    render(<ChecksCard title="Nearly ready" rows={rows} summary="2 of 6 checks clear" />);
    const card = screen.getByRole("region", { name: "Checks" });
    // A blocking row makes the count word red.
    expect(within(card).getByText("4 to sort").className).toContain("text-t-out");
    fireEvent.click(within(card).getByRole("button", { name: /Out, 6 days overdue/ }));
    expect(fix).toHaveBeenCalledOnce();
    // Three shown, the fourth behind `and 1 more ›`.
    expect(within(card).queryByText("B")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "and 1 more ›" }));
    expect(within(card).getByText("B")).toBeTruthy();
    expect(within(card).getByText(/2 checks clear/)).toBeTruthy();
  });

  it("the checks card says loading rather than all clear while its rows are unknown", () => {
    render(<ChecksCard title="Health" rows={null} loading="Checking health…" />);
    expect(screen.getByText("Checking health…")).toBeTruthy();
    expect(screen.queryByText("all clear")).toBeNull();
  });

  it("facts render as a labelled list, a missing fact muted", () => {
    render(
      <FactGrid columns={2} label="Facts">
        <FactCard label="Last scan" value="No scan yet" missing />
        <FactCard label="Owner" value="Owned" sub="Bought 1 Jan 2000" />
      </FactGrid>,
    );
    const list = screen.getByLabelText("Facts");
    expect(within(list).getByText("Last scan")).toBeTruthy();
    expect(within(list).getAllByText("No scan yet")[0].className).toContain("text-ink-2");
  });

  it("the stage strip marks the current step", () => {
    render(
      <StageStrip
        label="Stages"
        steps={[
          { key: "q", label: "Quoted", value: "$337.15", state: "done", fill: 100 },
          { key: "a", label: "Accepted", value: "waiting", state: "current", fill: 0 },
        ]}
      />,
    );
    const current = screen.getByText("Accepted").closest("li");
    expect(current?.getAttribute("aria-current")).toBe("step");
  });

  it("a notice is a note with its one fix, and a fold is closed by default", () => {
    render(
      <>
        <NoticeCard action={<button type="button">Reprice</button>}>2 lines are priced for 1 day.</NoticeCard>
        <CardFold summary="6 checks clear">
          <p>hidden detail</p>
        </CardFold>
      </>,
    );
    expect(screen.getByRole("note").textContent).toContain("2 lines are priced for 1 day.");
    expect(screen.getByText("hidden detail").closest("details")?.open).toBe(false);
  });
});
