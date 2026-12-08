// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { TabStrip } from "@/components/ui/tab-strip";

describe("TabStrip danger (exception segments)", () => {
  const items = (count: number) => [
    { value: "all", label: "All", count: 9 },
    { value: "needs", label: "Needs you", count, danger: true },
  ];

  it("prints the whole word red while the count is above zero", () => {
    render(<TabStrip value="all" onValueChange={() => {}} items={items(3)} />);
    const tab = screen.getByRole("tab", { name: /Needs you/ });
    expect(tab.className).toContain("text-red-text");
    expect(screen.getByRole("tab", { name: /^All/ }).className).not.toContain("text-red-text");
  });

  it("stays quiet at zero or while the count is loading", () => {
    const { rerender } = render(<TabStrip value="all" onValueChange={() => {}} items={items(0)} />);
    expect(screen.getByRole("tab", { name: /Needs you/ }).className).not.toContain("text-red-text");
    rerender(<TabStrip value="all" onValueChange={() => {}} items={[{ value: "needs", label: "Needs you", danger: true }]} />);
    expect(screen.getByRole("tab", { name: /Needs you/ }).className).not.toContain("text-red-text");
  });
});
