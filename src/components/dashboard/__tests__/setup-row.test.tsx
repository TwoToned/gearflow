// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { SetupRow } from "@/components/dashboard/setup-panel";

describe("SetupRow", () => {
  test("a done step keeps its width and its name takes what is left (a long model name never cuts the step)", () => {
    render(<ul><SetupRow item={{ key: "gear", label: "Add a piece of gear you own", href: "/assets", where: "Assets", done: true, meta: "EW-DX EM 2 Dante (S1-10)" }} /></ul>);
    const step = screen.getByText("Add a piece of gear you own");
    const name = screen.getByText("EW-DX EM 2 Dante (S1-10)");
    expect(step.className).toContain("flex-initial");
    expect(step.className).not.toContain("flex-1");
    expect(name.className).toMatch(/flex-1 basis-0/);
    expect(name.getAttribute("title")).toBe("EW-DX EM 2 Dante (S1-10)");
  });

  test("a step with no name fills the row", () => {
    render(<ul><SetupRow item={{ key: "tax", label: "Set your currency and tax details", href: "/settings", where: "Billing", done: false }} /></ul>);
    expect(screen.getByText("Set your currency and tax details").className).toContain("flex-1");
  });
});
