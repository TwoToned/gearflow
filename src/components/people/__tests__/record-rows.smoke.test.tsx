// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { RecordRows, type RecordRow } from "@/components/people/record-rows";
import { RecordShell } from "@/components/people/record-shell";

/**
 * Audit P1 / P5: the record list tab rendered for real (§4.1): filter words with counts, a select-page header,
 * a BulkBar over the ticked rows, the row ⋯ opened, a footer, Show more, and the phone's one dock (sticky
 * primary, replaced by the BulkBar while rows are ticked).
 */
const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mobile.value }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/clients/k1",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/components/layout/page-meta", () => ({ PageMeta: () => null }));

afterEach(() => {
  cleanup();
  mobile.value = false;
});

const rows = (n: number): RecordRow[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `r${i}`,
    title: `Job ${i}`,
    meta: ["11 Nov", null],
    status: { label: i % 2 ? "Done" : "Open", intent: "neutral" as const },
    amount: 1000,
    words: [i % 2 ? "completed" : "open"],
    menu: { items: [{ key: "open", label: "Open it", group: "edit" as const, onSelect: vi.fn() }] },
  }));
const words = [{ key: "open", label: "Open" }, { key: "completed", label: "Completed" }];

describe("RecordRows", () => {
  it("shows words with counts, filters by a word and keeps the footer in step", async () => {
    render(<RecordRows noun="job" empty="none" rows={rows(4)} words={words} />);
    expect(screen.getByRole("button", { name: /All\s*4/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Open\s*2/ })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Completed\s*2/ }));
    expect(screen.queryByText("Job 0")).toBeNull();
    expect(screen.getByText("Job 1")).toBeTruthy();
    expect(screen.getByText("2 jobs")).toBeTruthy();
  });

  it("ticks rows into a BulkBar whose verbs carry the count, and the row ⋯ opens", async () => {
    const copy = vi.fn();
    render(<RecordRows noun="job" empty="none" rows={rows(3)} bulk={(ids) => [{ key: "copy", group: "reporting" as const, label: (n) => `Copy ${n} numbers`, onSelect: () => copy(ids) }]} />);
    expect(screen.getAllByRole("checkbox").length).toBe(4); // select-page + 3 rows
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Job 0" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Job 2" }));
    const bar = screen.getByText(/2 jobs selected/).closest("div")!.parentElement!;
    await userEvent.click(within(bar).getByRole("button", { name: "Copy 2 numbers" }));
    expect(copy).toHaveBeenCalledWith(["r0", "r2"]);
    const user = userEvent.setup();
    await user.click(screen.getAllByRole("button", { name: "Job 1 actions" })[0]);
    expect(await screen.findByText("Open it")).toBeTruthy();
  });

  it("has no checkboxes without bulk, and pages with Show more", async () => {
    render(<RecordRows noun="job" empty="none" rows={rows(30)} pageSize={25} />);
    expect(screen.queryAllByRole("checkbox").length).toBe(0);
    expect(screen.queryByText("Job 25")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Show 5 more · 5 left/ }));
    expect(screen.getByText("Job 29")).toBeTruthy();
  });

  it("prints the tab's own action and footer in place of the count", () => {
    const add = vi.fn();
    render(<RecordRows noun="job" empty="none" rows={rows(1)} action={{ label: "+ New job", onSelect: add }} footer="Outstanding $5" />);
    fireEvent.click(screen.getByRole("button", { name: "+ New job" }));
    expect(add).toHaveBeenCalled();
    expect(screen.getByText("Outstanding $5")).toBeTruthy();
  });
});

describe("RecordShell phone primary", () => {
  const shell = (bulk: boolean) => (
    <RecordShell
      title="Hilton"
      status={{ label: "Active", intent: "success" }}
      meta={[]}
      phonePrimary={{ label: "Edit", onSelect: vi.fn() }}
      tabs={[{ value: "overview", label: "Overview", panel: <RecordRows noun="job" empty="x" rows={rows(2)} bulk={bulk ? () => [{ key: "c", group: "reporting" as const, label: () => "Copy", onSelect: vi.fn() }] : undefined} /> }]}
    />
  );

  it("is sticky on a phone and is replaced by the BulkBar while rows are ticked", async () => {
    mobile.value = true;
    render(shell(true));
    expect(screen.getAllByRole("button", { name: "Edit" }).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Job 0" }));
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
  });

  it("a phone shows ONE Edit: the header drops its own while the sticky bar says Edit; desktop keeps the header's", () => {
    const withEdit = (
      <RecordShell
        title="Hilton"
        status={{ label: "Active", intent: "success" }}
        meta={[]}
        onEdit={vi.fn()}
        phonePrimary={{ label: "Edit", onSelect: vi.fn() }}
        tabs={[{ value: "overview", label: "Overview", panel: <p>x</p> }]}
      />
    );
    mobile.value = true;
    const { unmount } = render(withEdit);
    expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(1);
    unmount();
    mobile.value = false;
    render(withEdit);
    expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(1);
  });

  it("is absent on desktop (the header carries Edit)", () => {
    render(shell(false));
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });
});
