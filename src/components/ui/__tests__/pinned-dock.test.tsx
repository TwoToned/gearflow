// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";

import { PinnedAboveBottomNav } from "@/components/ui/bulk-bar";

/** The phone dock publishes its height so the shell's main can pad the end of the page clear of it. */

const dockVar = () => document.documentElement.style.getPropertyValue("--pinned-dock-h");

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PinnedAboveBottomNav", () => {
  it("publishes the tallest mounted dock's height (+ the gap) and clears it when the last one unmounts", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const h = this.dataset.slot === "pinned-dock" ? Number(this.firstElementChild?.getAttribute("data-h") ?? 0) : 0;
      return { height: h, width: 0, top: 0, left: 0, right: 0, bottom: h, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const tree = (both: boolean) => (
      <>
        <PinnedAboveBottomNav><div data-h="44">+ New job</div></PinnedAboveBottomNav>
        {both && <PinnedAboveBottomNav><div data-h="90">Prep</div></PinnedAboveBottomNav>}
      </>
    );
    const { rerender, unmount } = render(tree(true));
    expect(dockVar()).toBe("98px");
    rerender(tree(false));
    expect(dockVar()).toBe("52px");
    unmount();
    expect(dockVar()).toBe("");
  });
});
