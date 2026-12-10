// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Stat } from "@/components/ui/stat";

/**
 * A figure is one line, never broken mid-number (`break-all` once printed `$29,657.0` over `1` on Fleet ROI), and its
 * size is the design size capped by what fits the tile: `min(cap, 100 / (chars × 0.66) cqi)`.
 */
describe("Stat", () => {
  it("keeps the figure on one line and fits its size to the tile from its own length", () => {
    const { getByText } = render(<Stat bright figure="$29,657.01" label="Revenue attributed" />);
    const fig = getByText("$29,657.01");
    expect(fig.className).toContain("whitespace-nowrap");
    expect(fig.className).not.toContain("break-all");
    // 10 characters × 0.66em: the tile's width / 6.6 (15.15cqi), never more than 38px.
    expect(fig.style.fontSize).toBe("min(38px, 15.15cqi)");
    expect(fig.parentElement!.className).toContain("@container");
  });

  it("a sibling caps at 24px; a node figure keeps the design size", () => {
    const { getByText } = render(<><Stat figure={44} label="Models earning" /><Stat figure={<b>n/a</b>} label="x" /></>);
    expect(getByText("44").style.fontSize).toBe("min(24px, 75.76cqi)");
    expect(getByText("n/a").parentElement!.style.fontSize).toBe("");
  });
});
