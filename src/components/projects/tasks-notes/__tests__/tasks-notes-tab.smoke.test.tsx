// @vitest-environment jsdom
//
// UX Phase 10: `?tab=notes|files|discussion|tasks` all land on the ONE Tasks & notes tab
// and scroll to their section; the phone's chip row jumps to each. The four sections are
// stubbed so this tests only the tab's own scroll wiring.
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/projects/tasks-notes/tasks-section", () => ({
  TasksSection: ({ onSelectionChange }: { onSelectionChange?: (n: number) => void }) => (
    <div>
      <p>tasks body</p>
      <button type="button" onClick={() => onSelectionChange?.(2)}>stub select two</button>
      <button type="button" onClick={() => onSelectionChange?.(0)}>stub clear selection</button>
    </div>
  ),
}));
vi.mock("@/components/projects/tasks-notes/files-section", () => ({ FilesSection: () => <p>files body</p> }));
vi.mock("@/components/projects/tasks-notes/notes-section", () => ({ NotesSection: () => <p>notes body</p> }));
vi.mock("@/components/projects/tasks-notes/discussion-section", () => ({ DiscussionSection: () => <p>discussion body</p> }));
vi.mock("@/components/projects/tasks-notes/section-meta", () => ({
  TasksHeadingMeta: () => <span>· 5 open</span>,
  FilesHeadingMeta: () => null,
  DiscussionHeadingMeta: () => null,
}));
const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mobile.value }));
vi.mock("@/components/projects/version-not-tracked-note", () => ({ VersionNotTrackedNote: () => null }));

import { TasksNotesTab } from "@/components/projects/tasks-notes/tasks-notes-tab";

const scrolled: string[] = [];
beforeEach(() => {
  scrolled.length = 0;
  mobile.value = false;
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this.querySelector("h2")?.textContent ?? "?");
  };
});

const notes = { crewNotes: "", internalNotes: "", clientNotes: "" };
const tab = (section: "tasks" | "notes" | "files" | "discussion" | null) => (
  <TasksNotesTab projectId="p1" orgId="org1" section={section} composedNotes={notes} onSaveNote={vi.fn()} onOpenTab={vi.fn()} />
);

describe("TasksNotesTab", () => {
  it.each([
    ["notes", "Notes"],
    ["files", "Files"],
    ["discussion", "Discussion"],
    ["tasks", "Tasks"],
  ] as const)("a ?tab=%s deep link scrolls to the %s section", (section, heading) => {
    render(tab(section));
    expect(scrolled).toEqual([heading]);
  });

  it("with no section it scrolls nowhere, and the chip row jumps to a section", async () => {
    const user = userEvent.setup();
    render(tab(null));
    expect(scrolled).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Files" }));
    expect(scrolled).toEqual(["Files"]);
  });

  it("each section is a record card named by its title, two columns of cards", () => {
    const { container } = render(tab(null));
    for (const title of ["Tasks", "Files", "Notes", "Discussion"]) {
      const region = screen.getByRole("region", { name: title });
      expect(region.querySelector(".rounded-\\[var\\(--r\\)\\].border")).toBeTruthy();
    }
    const columns = container.querySelectorAll(".xl\\:grid-cols-2 > div");
    expect([...columns].map((c) => [...c.querySelectorAll("h2")].map((h) => h.textContent))).toEqual([
      ["Tasks", "Files"],
      ["Notes", "Discussion"],
    ]);
  });

  it("the section heading carries its counts beside the label, and the chip row marks the section you jumped to", async () => {
    const user = userEvent.setup();
    render(tab(null));
    expect(screen.getByText("· 5 open")).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Jump to a section" });
    await user.click(screen.getByRole("button", { name: "Files" }));
    expect(nav.querySelector('[aria-current="true"]')?.textContent).toBe("Files");
  });

  it("phone: a sticky + Add task focuses the add row", async () => {
    mobile.value = true;
    const user = userEvent.setup();
    render(
      <>
        <input aria-label="New task title" />
        {tab(null)}
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Add task" }));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("New task title");
  });

  it("phone: the sticky + Add task yields to the BulkBar while tasks are selected, and returns after", async () => {
    mobile.value = true;
    const user = userEvent.setup();
    render(tab(null));
    expect(screen.getByRole("button", { name: "Add task" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "stub select two" }));
    expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "stub clear selection" }));
    expect(screen.getByRole("button", { name: "Add task" })).toBeTruthy();
  });
});
