// @vitest-environment jsdom
import React, { Suspense } from "react";
import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";

/**
 * The client record's Overview on the record-card kit (record cards, 2026-12-11): the lead card says where the
 * account is, what needs a look is a checks card (each row the button to its fix), the facts are cards, and the
 * money is absent (never zero) when the server sent no account (the job-cost line).
 */
const st = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  client: {} as Record<string, unknown> | null | undefined,
  account: undefined as unknown,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: st.replace, push: st.push }),
  usePathname: () => "/clients/cl1",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/components/layout/page-meta", () => ({ PageMeta: () => null }));
vi.mock("convex/react", () => ({ useConvex: () => ({ query: async () => undefined }), useConvexAuth: () => ({ isAuthenticated: true }), useMutation: () => vi.fn() }));
vi.mock("../../../../../../convex/_generated/api", () => {
  const leaf = (a: string, b: string) => ({ __name: `${a}.${b}` });
  const api = new Proxy({}, { get: (_t, a) => new Proxy({}, { get: (_u, b) => leaf(String(a), String(b)) }) });
  return { api };
});
vi.mock("@/hooks/use-authed-query", () => ({
  useAuthedQuery: (q: { __name: string }) => (q.__name === "clients.detail" ? st.client : q.__name === "clientRecord.clientAccount" ? st.account : null),
}));
vi.mock("@/hooks/use-activity-log", () => ({ useEntityActivityLog: () => ({ data: { items: [] } }) }));
vi.mock("@/hooks/use-native-client-writes", () => ({ useClientWrites: () => ({ archive: vi.fn() }) }));
vi.mock("@/hooks/use-xero-linked", () => ({ useXeroLinked: () => false }));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org1" } }), useSession: () => ({ data: { user: { id: "u1", name: "A" } } }) }));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => true }));
vi.mock("@/components/auth/require-permission", () => ({ RequirePermission: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/auth/permission-gate", () => ({ CanDo: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/clients/client-merge-dialog", () => ({ ClientMergeDialog: () => null }));
vi.mock("@/components/clients/xero-contact-card", () => ({ XeroContactCard: () => null }));

import ClientDetailPage from "../page";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(() => cleanup());

const client = {
  id: "cl1", name: "Hilton Events", type: "CORPORATE", isActive: true, contacts: [], contactName: null, tags: [], media: [],
  projects: [{ id: "p1", projectNumber: "#2341", name: "Gala", status: "CONFIRMED" }],
};
const params = () => Promise.resolve({ id: "cl1" });
async function renderPage() {
  await act(async () => {
    render(
      <Suspense fallback={<div>Loading…</div>}>
        <ClientDetailPage params={params()} />
      </Suspense>,
    );
    await Promise.resolve();
  });
}

describe("ClientDetailPage Overview (record-card kit)", () => {
  it("leads with the account, puts what needs a look on a checks card and the facts on cards", async () => {
    st.client = client;
    st.account = { invoices: [], quotes: [], facts: { lifetime: 1200, quoted: 0 }, jobTotals: null, truncated: false };
    await renderPage();
    const summary = screen.getByRole("region", { name: "Summary" });
    expect(within(summary).getByText(/1 open job/)).toBeTruthy();
    // No primary contact: a checks-card row whose whole width opens Contacts.
    const health = screen.getByRole("region", { name: "Health" });
    within(health).getByRole("button", { name: /No primary contact/ }).click();
    expect(st.replace).toHaveBeenCalledWith("/clients/cl1?tab=contacts", { scroll: false });
    expect(screen.getByRole("region", { name: "Open jobs" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Notes" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Recent" })).toBeTruthy();
  });

  it("prints no money when the server sent no account (the job-cost line)", async () => {
    st.client = client;
    st.account = null;
    await renderPage();
    expect(screen.queryByText(/lifetime/)).toBeNull();
  });
});
