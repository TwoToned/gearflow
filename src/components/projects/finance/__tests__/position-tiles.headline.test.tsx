// @vitest-environment jsdom
import React from "react";
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";

import { TileHeadline } from "../position-tiles";

function headline(text: string) {
  const { container } = render(
    <dl>
      <TileHeadline headline={text} />
    </dl>,
  );
  return container.querySelector("dd")!;
}

describe("TileHeadline", () => {
  it("prints the whole amount, with the `of …` reference as its own muted part, and never truncates at any width", () => {
    const dd = headline("$784.71 of $3,138.85");
    expect(dd.textContent).toBe("$784.71 of $3,138.85");
    expect(dd.className).not.toMatch(/truncate/);
    const [figure, ref] = dd.querySelectorAll("span");
    expect(figure.textContent).toBe("$784.71");
    expect(ref.textContent).toBe("of $3,138.85");
    expect(ref.className).toContain("text-muted");
    expect(ref.className).toContain("whitespace-nowrap");
  });

  it("a headline with no reference is one figure", () => {
    const dd = headline("75%");
    expect(dd.textContent).toBe("75%");
    expect(dd.querySelectorAll("span")).toHaveLength(1);
  });
});
