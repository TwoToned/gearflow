// @vitest-environment jsdom
import React, { Suspense } from "react";
import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";

/**
 * The supplier record's Overview on the record-card kit (record cards, 2026-12-11): what is on hire as the lead card,
 * a late return as a checks-card row with its fix, the facts as cards, and Spend absent (never zero) when the server
 * did not send it (the job-cost line).
 */
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 11);
const st = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  supplier: null as Record<string, unknown> | null,
  orders: [] as unknown[],
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: st.replace, push: st.push }),
  usePathname: () => "/suppliers/s1",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/use-stable-now", () => ({ useStableNow: () => NOW }));
vi.mock("@/components/layout/page-meta", () => ({ PageMeta: () => null }));
vi.mock("convex/react", () => ({ useConvex: () => ({ query: async () => undefined }), useConvexAuth: () => ({ isAuthenticated: true }), useMutation: () => vi.fn() }));
vi.mock("../../../../../../convex/_generated/api", () => {
  const leaf = (a: string, b: string) => ({ __name: `${a}.${b}` });
  const api = new Proxy({}, { get: (_t, a) => new Proxy({}, { get: (_u, b) => leaf(String(a), String(b)) }) });
  return { api };
});
vi.mock("@/hooks/use-server-query", () => ({
  useServerQuery: ({ queryKey }: { queryKey: unknown[] }) => ({ data: queryKey[0] === "supplier" ? st.supplier : undefined, isLoading: false }),
}));
vi.mock("@/hooks/use-authed-query", () => ({ useAuthedQuery: () => [] }));
vi.mock("@/hooks/use-supplier-orders", () => ({ useSupplierOrdersBySupplier: () => ({ orders: st.orders }) }));
vi.mock("@/hooks/use-supplier-writes", () => ({ useSupplierWrites: () => ({ remove: vi.fn() }) }));
vi.mock("@/components/suppliers/record/use-supplier-record-writes", () => ({ useSupplierRecordWrites: () => ({}) }));
vi.mock("@/components/suppliers/orders/use-duplicate-order", () => ({ useDuplicateOrder: () => vi.fn() }));
vi.mock("@/hooks/use-activity-log", () => ({ useEntityActivityLog: () => ({ data: { items: [] } }) }));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org1" } }), useSession: () => ({ data: { user: { id: "u1", name: "A" } } }) }));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => true }));
vi.mock("@/components/auth/require-permission", () => ({ RequirePermission: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/auth/permission-gate", () => ({ CanDo: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import SupplierDetailPage from "../page";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(() => cleanup());

const supplier = { id: "s1", name: "Acme Hire", isActive: true, tags: [], contactName: "Jo", notes: null, _count: { orders: 1 } };
const lateHire = {
  id: "o1", orderNumber: "SH-0012", type: "SUBHIRE", status: "RECEIVED", units: 4, total: 900,
  orderDate: NOW - 10 * DAY, receivedDate: NOW - 8 * DAY, returnDueDate: NOW - 2 * DAY, returnedDate: null,
  project: { id: "p1", projectNumber: "#2341", name: "Gala" },
};
const params = () => Promise.resolve({ id: "s1" });
async function renderPage() {
  await act(async () => {
    render(
      <Suspense fallback={<div>Loading…</div>}>
        <SupplierDetailPage params={params()} />
      </Suspense>,
    );
    await Promise.resolve();
  });
}

describe("SupplierDetailPage Overview (record-card kit)", () => {
  it("leads with what is on hire, a late return is a checks-card row that opens the order, facts are cards", async () => {
    st.supplier = supplier;
    st.orders = [lateHire];
    await renderPage();
    expect(within(screen.getByRole("region", { name: "Summary" })).getByText(/4 units on hire/)).toBeTruthy();
    within(screen.getByRole("region", { name: "Health" })).getByRole("button", { name: /SH-0012 return 2d overdue/ }).click();
    expect(st.push).toHaveBeenCalledWith("/suppliers/s1/orders/o1");
    expect(screen.getByRole("region", { name: "Account" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Recent" })).toBeTruthy();
  });

  it("prints no Spend card when the server sent no spend (the job-cost line)", async () => {
    st.supplier = supplier;
    st.orders = [];
    await renderPage();
    expect(screen.queryByRole("region", { name: "Spend" })).toBeNull();
    expect(screen.getByText(/Nothing needs a look/)).toBeTruthy();
  });
});
