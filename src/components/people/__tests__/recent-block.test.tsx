// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

vi.mock("@/hooks/use-activity-log", () => ({
  useEntityActivityLog: () => ({ data: { items: [{ id: "a1", summary: "Updated kit Mic case", userName: "Jayden Nawotka", createdAt: "2026-03-14T09:40:00.000Z" }] }, isLoading: false }),
}));
vi.mock("@/components/providers/format-provider", () => ({ useFormatters: () => ({ formatDate: () => "14 Mar 2026" }) }));

import { RecentBlock } from "@/components/people/record-overview";

describe("RecentBlock (every record's Recent: people, model, kit, location)", () => {
  test("muted lines with the first name, never an action badge, and History › only when the record has one", () => {
    const onHistory = vi.fn();
    const { container, rerender } = render(<RecentBlock entityType="kit" entityId="k1" onHistory={onHistory} />);
    expect(container.textContent).toContain("Jayden Updated kit Mic case · 14 Mar 2026");
    expect(container.textContent).not.toMatch(/UPDATE/);
    fireEvent.click(screen.getByRole("button", { name: /History/ }));
    expect(onHistory).toHaveBeenCalledOnce();
    rerender(<RecentBlock entityType="model" entityId="m1" />);
    expect(screen.queryByRole("button", { name: /History/ })).toBeNull();
  });
});
