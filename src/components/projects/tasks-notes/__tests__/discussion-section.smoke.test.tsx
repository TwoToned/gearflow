// @vitest-environment jsdom
//
// UX Phase 10 (spec §8c): the Discussion section on the Tasks & notes tab renders
// the REAL shared thread body inline (not a Sheet). The composer's `@ Mention ▾` is
// OPENED, the `Blocking` switch is flipped, and the post goes through the one
// `createThread` write with `isBlocking`.
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FunctionReference } from "convex/server";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

const T = (id: string, over: Record<string, unknown> = {}) => ({ _id: id, status: "open", isBlocking: false, createdByName: "Sam Lee", createdAt: 1, updatedAt: 1, ...over });
let THREADS: unknown[] = [];
const COMMENTS = [
  { _id: "c1", body: "Hold prep until the PO lands", authorId: "u1", authorName: "Sam Lee", authorColor: "#cc0000", createdAt: 1 },
  { _id: "c2", body: "PO is chased", authorId: "u2", authorName: "Bob Ray", authorColor: "#0000cc", createdAt: 2 },
];
const resolveThread = vi.fn(async () => ({}));
const createThread = vi.fn(async () => ({ id: "t1" }));
vi.mock("@/hooks/use-collaboration-writes", () => ({
  useCollaborationWrites: () => ({ createThread, addComment: vi.fn(), resolveThread, reopenThread: vi.fn(), setThreadBlocking: vi.fn() }),
}));
vi.mock("@/hooks/use-authed-query", async () => {
  const { getFunctionName } = await import("convex/server");
  return {
    useAuthedQuery: (q: FunctionReference<"query">, args: unknown) => {
      if (args === "skip") return undefined;
      const name = getFunctionName(q);
      if (name === "collaboration:listThreadCommentCounts") return { __entity__: { open: 1, total: 1, blockingOpen: 0 }, li1: { open: 2, total: 2, blockingOpen: 0 } };
      if (name === "collaboration:listComments") return COMMENTS;
      return THREADS;
    },
  };
});
vi.mock("@/hooks/use-server-query", () => ({ useServerQuery: () => ({ data: [{ userId: "u2", name: "Bob", email: "b@x.co" }] }) }));
vi.mock("@/hooks/use-server-mutation", () => ({
  useServerMutation: (o: { mutationFn: (v: { body: string }) => Promise<unknown> }) => ({ mutate: (v: { body: string }) => void o.mutationFn(v), isPending: false }),
}));
vi.mock("@/server/org-members", () => ({ getMentionableMembers: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
let canBlock = true;
vi.mock("@/lib/use-permissions", () => ({ useCanDo: (_r: string, action: string) => (action === "manage_line_items" ? canBlock : true) }));

import { DiscussionSection } from "@/components/projects/tasks-notes/discussion-section";

beforeEach(() => {
  vi.clearAllMocks();
  canBlock = true;
  THREADS = [];
});

describe("DiscussionSection", () => {
  it("renders inline (no Sheet), counts line-item threads and jumps to Equipment", async () => {
    const user = userEvent.setup();
    const onOpenEquipment = vi.fn();
    render(<DiscussionSection projectId="p1" orgId="org1" onOpenEquipment={onOpenEquipment} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Start a discussion…" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /On line items · 2 open/ }));
    expect(onOpenEquipment).toHaveBeenCalledTimes(1);
  });

  it("a caller without project:manage_line_items gets NO Blocking control (absent, not an error)", async () => {
    canBlock = false;
    const user = userEvent.setup();
    render(<DiscussionSection projectId="p1" orgId="org1" onOpenEquipment={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Start a discussion…" }));
    expect(screen.queryByRole("button", { name: /Blocking/ })).toBeNull();
    expect(screen.getByLabelText("New discussion")).toBeTruthy(); // a plain discussion is still open to them
  });

  it("the Blocking word posts a blocking thread; the @ Mention picker opens", async () => {
    const user = userEvent.setup();
    render(<DiscussionSection projectId="p1" orgId="org1" onOpenEquipment={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Start a discussion…" }));
    await user.type(screen.getByLabelText("New discussion"), "Hold prep until the PO lands");
    await user.click(screen.getByRole("button", { name: /○ Blocking/ }));
    expect(screen.getByRole("button", { name: /● Blocking · holds prep & dispatch/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Mention/ }));
    expect(await screen.findByRole("menuitemcheckbox", { name: /Bob/ })).toBeTruthy();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Post" }));
    expect(createThread).toHaveBeenCalledWith("project", "p1", "Hold prep until the PO lands", undefined, undefined, expect.objectContaining({ isBlocking: true, projectId: "p1" }));
  });

  it("a thread shows the author name, a blocking word, a replies expander and Resolve / Unblock; resolved threads fold", async () => {
    THREADS = [T("t1", { isBlocking: true }), T("t2", { status: "resolved" })];
    const user = userEvent.setup();
    render(<DiscussionSection projectId="p1" orgId="org1" onOpenEquipment={vi.fn()} />);
    const open = screen.getByTestId("thread-t1");
    expect(open.textContent).toContain("Sam Lee");
    expect(open.textContent).toContain("● Blocking · holds prep");
    expect(screen.queryByTestId("thread-t2")).toBeNull();
    await user.click(screen.getByRole("button", { name: /1 reply ›/ }));
    expect(screen.getByText("PO is chased")).toBeTruthy();
    await user.click(screen.getAllByRole("button", { name: "Resolve" })[0]);
    expect(resolveThread).toHaveBeenCalledWith("t1");
    expect(screen.getAllByRole("button", { name: "Unblock" }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /Show 1 resolved ›/ }));
    expect(screen.getByTestId("thread-t2")).toBeTruthy();
  });
});
