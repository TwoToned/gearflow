// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { JobToolbar } from "@/components/warehouse/job/job-toolbar";

/** The To pick toolbar on a phone: one sideways case strip, never a column of 44px rows; no stray hint line. */
describe("JobToolbar (phone layout)", () => {
  const props = {
    stage: "pick" as const,
    cases: ["Mic Belt Bag", "Mac Case", "Pelican 1450", "Pelican 1500", "Tactix Case", "Battery Box"].map((label, i) => ({ id: `c${i}`, label, packed: i })),
    choice: null,
    onChoose: vi.fn(),
    onNewCase: vi.fn(),
    needs: { count: 0, on: false, toggle: vi.fn() },
    find: { value: "", onChange: vi.fn() },
    checks: { mode: "ask" as const, onModeChange: vi.fn(), pending: 0, onRun: vi.fn() },
  };

  it("the case words are one no-wrap strip that scrolls sideways below md, each word on one line", () => {
    render(<JobToolbar {...props} />);
    const group = screen.getByRole("group", { name: "Packing into" });
    expect(group.className).toContain("max-md:overflow-x-auto");
    expect(group.className).not.toMatch(/(^|\s)flex-wrap(\s|$)/);
    expect(screen.getByRole("button", { name: /Pelican 1500/ }).className).toContain("whitespace-nowrap");
  });

  it("the unchosen-checks hint is desktop only", () => {
    render(<JobToolbar {...props} />);
    const hint = screen.getByText("asked on the first scan that needs one");
    expect(hint.className).toContain("hidden");
    expect(hint.className).toContain("md:inline");
  });

  it("an empty needs filter is desktop only; with something to filter it shows everywhere", () => {
    const { rerender } = render(<JobToolbar {...props} />);
    expect(screen.getByRole("button", { name: "Nothing needs you" }).className).toContain("max-md:hidden");
    rerender(<JobToolbar {...props} needs={{ count: 2, on: false, toggle: vi.fn() }} />);
    expect(screen.getByRole("button", { name: "2 need you" }).className).not.toContain("max-md:hidden");
  });
});
