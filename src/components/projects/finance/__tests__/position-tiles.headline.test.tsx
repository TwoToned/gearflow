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
  it("prints the whole amount, with the `of …` reference as its own muted part, and never truncates on a phone", () => {
    const dd = headline("$784.71 of $3,138.85");
    expect(dd.textContent).toBe("$784.71 of $3,138.85");
    expect(dd.className).not.toMatch(/(^|\s)truncate(\s|$)/);
    const ref = dd.querySelector("span")!;
    expect(ref.textContent).toBe("of $3,138.85");
    expect(ref.className).toContain("max-md:text-muted");
  });

  it("a headline with no reference is one figure", () => {
    const dd = headline("75%");
    expect(dd.textContent).toBe("75%");
    expect(dd.querySelector("span")).toBeNull();
  });
});
