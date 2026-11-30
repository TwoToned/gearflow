// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { JoinRequestApprovals } from "@/components/settings/join-request-approvals";

const state = vi.hoisted(() => ({ approve: vi.fn(), reject: vi.fn() }));

vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org_1" } }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-server-query", () => ({
  useServerQuery: () => ({
    data: [
      { id: "r1", name: "Ana Ruiz", email: "ana@x.com", createdAt: "2026-11-01T00:00:00Z" },
      { id: "r2", name: null, email: "bo@x.com", createdAt: "2026-11-02T00:00:00Z" },
    ],
    isLoading: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/use-server-mutation", () => ({ useServerMutation: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock("@/server/org-join", () => ({
  getPendingJoinRequests: vi.fn(),
  approveJoinRequest: (...a: unknown[]) => state.approve(...a),
  rejectJoinRequest: (...a: unknown[]) => state.reject(...a),
}));

afterEach(() => {
  cleanup();
  state.approve.mockReset();
  state.reject.mockReset();
});

describe("JoinRequestApprovals bulk", () => {
  it("ticking rows offers Approve n and Reject n; Approve loops the existing write", async () => {
    state.approve.mockResolvedValue(undefined);
    render(<JoinRequestApprovals />);
    expect(screen.queryByRole("button", { name: /^Approve \d/ })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Ana Ruiz" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select bo@x.com" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve 2" }));
    await waitFor(() => expect(state.approve).toHaveBeenCalledTimes(2));
    expect(state.approve.mock.calls.map((c) => c[0])).toEqual(["r1", "r2"]);
  });

  it("Reject n asks first, then loops the existing write", async () => {
    state.reject.mockResolvedValue(undefined);
    render(<JoinRequestApprovals />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Ana Ruiz" }));
    fireEvent.click(screen.getByRole("button", { name: "Reject 1" }));
    expect(state.reject).not.toHaveBeenCalled();
    expect(await screen.findByText("Reject 1 request?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(state.reject).toHaveBeenCalledWith("r1"));
  });
});
