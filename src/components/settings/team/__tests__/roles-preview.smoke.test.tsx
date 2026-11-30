// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

import { RolesGridView } from "../roles-grid-view";

describe("Preview as role…", () => {
  it("opens the picker and describes what the chosen role sees in Settings, read-only", async () => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    window.HTMLElement.prototype.hasPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    render(<RolesGridView />);
    expect(screen.queryByRole("status")).toBeNull();
    await userEvent.click(screen.getByRole("combobox", { name: /preview as role/i }));
    await userEvent.click(await screen.findByRole("option", { name: "Viewer" }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toMatch(/Viewer/);
    expect(status.textContent).toMatch(/Access denied/);
    await userEvent.click(screen.getByRole("combobox", { name: /preview as role/i }));
    await userEvent.click(await screen.findByRole("option", { name: "Admin" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/preview only/i);
  });
});
