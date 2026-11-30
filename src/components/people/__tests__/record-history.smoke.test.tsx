// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { RecordHistory } from "@/components/people/record-history";
import { OverviewHero, OverviewRows } from "@/components/people/record-overview";

/** Audit P2 / P4: the History composer posts an entity note, the words filter, day headings and the footer render. */
const createThread = vi.hoisted(() => vi.fn(async () => ({ threadId: "t9" })));
vi.mock("@/hooks/use-collaboration-writes", () => ({ useCollaborationWrites: () => ({ createThread }) }));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org1" } }) }));
vi.mock("@/hooks/use-authed-query", () => ({
  useAuthedQuery: (ref: unknown, args: unknown) => {
    if (args === "skip") return undefined;
    const a = args as { threadId?: string; kind?: string };
    // `activityLog.recordHistory`: the record's rows, each with its DERIVED type word.
    if (a.kind) {
      return {
        items: [
          { id: "a1", action: "update", summary: "changed the terms", userName: "Sam Lee", createdAt: "2026-11-10T09:30:00.000Z", type: "change" },
          { id: "a2", action: "comment_created", summary: "started a discussion", userName: "Sam Lee", createdAt: "2026-11-10T09:31:00.000Z", type: "change" },
          { id: "a3", action: "update", summary: "sent the quote for #2341", userName: "Sam Lee", createdAt: "2026-11-10T09:20:00.000Z", type: "job" },
        ],
      };
    }
    if (a.threadId) return [{ body: "Call before bumping in", createdAt: 1 }];
    return [{ _id: "t1", createdAt: Date.parse("2026-11-10T10:00:00Z"), createdByName: "Ana Ng" }];
  },
}));
vi.mock("@/components/providers/format-provider", () => ({
  useFormatters: () => ({ formatDate: () => "10 Nov 2026", formatDateWithTime: () => "10 Nov 2026, 10:00" }),
}));

afterEach(cleanup);

describe("RecordHistory", () => {
  it("shows notes and changes, hides the thread's own audit row, filters by word and posts a note", async () => {
    render(<RecordHistory entityType="client" entityId="c1" />);
    expect(screen.getByText("changed the terms")).toBeTruthy();
    expect(screen.getByText("Call before bumping in")).toBeTruthy();
    // The `started a discussion` row is replaced by the note's text, never shown twice.
    expect(screen.queryByText("started a discussion")).toBeNull();
    expect(screen.getByText("3 events · newest first")).toBeTruthy();

    // The type words are this record kind's (a client: Jobs · Money), each filtering by the row's derived type.
    expect(screen.getByRole("button", { name: "Money" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Calls" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Jobs" }));
    expect(screen.getByText("sent the quote for #2341")).toBeTruthy();
    expect(screen.queryByText("changed the terms")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All" }));

    fireEvent.click(screen.getByRole("button", { name: "Notes" }));
    expect(screen.queryByText("changed the terms")).toBeNull();

    fireEvent.change(screen.getByLabelText("Add a note"), { target: { value: "  Pay on the 30th " } });
    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    await waitFor(() => expect(createThread).toHaveBeenCalledWith("client", "c1", "Pay on the 30th"));
  });
});

describe("Overview blocks", () => {
  it("renders the hero with its health row and a linked section", () => {
    render(
      <>
        <OverviewHero overline="Account" headline="$11,940 outstanding" lead="14 jobs · 3 open" items={[{ key: "x", text: "INV-1 overdue", action: { label: "Chase", onSelect: vi.fn() } }]} allClear="ok" />
        <OverviewRows title="Open jobs" count={1} empty="none" rows={[{ id: "j", code: "#2341", title: "Gala", href: "/projects/j" }]} />
      </>,
    );
    expect(screen.getByText("$11,940 outstanding")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Chase/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Gala/ }).getAttribute("href")).toBe("/projects/j");
  });
});
