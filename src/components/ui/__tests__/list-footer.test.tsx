// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ListFooter } from "@/components/ui/list-page-parts";

const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mobile.value }));

const footer = (total: number, shown = total) => <ListFooter total={total} page={1} pageSize={25} shown={shown} noun="records" onPage={vi.fn()} />;

describe("ListFooter", () => {
  it("desktop: one page is just the count; the range comes with a second page", () => {
    mobile.value = false;
    const { container, rerender } = render(footer(1));
    expect(container.textContent).toBe("1 record");
    rerender(footer(3));
    expect(container.textContent).toBe("3 records");
    rerender(footer(38, 25));
    expect(screen.getByText(/38 records · 1–25/)).toBeTruthy();
  });

  it("phone: the last batch says how many it shows, never '· 0 left'", () => {
    mobile.value = true;
    render(footer(30, 25));
    expect(screen.getByRole("button", { name: "Show 5 more" })).toBeTruthy();
  });
});
