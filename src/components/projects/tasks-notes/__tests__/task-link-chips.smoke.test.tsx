// @vitest-environment jsdom
//
// Every link kind renders a chip (a kind with no icon used to throw and break the whole Tasks section).
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { TaskLinkChips } from "@/components/projects/tasks-notes/task-link-chips";
import type { TaskLink, TaskLinkKind } from "@/lib/task-links";

const KINDS: TaskLinkKind[] = ["lineItem", "file", "discussion", "service"];
const links: TaskLink[] = KINDS.map((kind) => ({ id: kind, taskId: "t1", taskTitle: "Book truck", kind, linkedId: `${kind}-1`, label: `${kind} label` }));

describe("TaskLinkChips", () => {
  it("renders a chip for every link kind, including a service", () => {
    render(<TaskLinkChips links={links} showAll />);
    expect(screen.getAllByRole("listitem")).toHaveLength(KINDS.length);
    expect(screen.getByRole("button", { name: "Service: service label" })).toBeTruthy();
  });

  it("opens a service chip", async () => {
    const onOpen = vi.fn();
    render(<TaskLinkChips links={links} showAll onOpen={onOpen} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Service: service label" }));
    expect(onOpen).toHaveBeenCalledWith(links[3]);
  });
});
