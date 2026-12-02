// @vitest-environment node
import { describe, expect, test, vi } from "vitest";
import { buildTaskRowActions } from "@/lib/row-actions/task-row";

const h = () => ({
  onEdit: vi.fn(),
  onToggleDone: vi.fn(),
  onSetDue: vi.fn(),
  onDelete: vi.fn(),
  onLink: vi.fn(),
  onDuplicate: vi.fn(),
  onSetStatus: vi.fn(),
});
const T = { title: "Book truck" };
const keys = (s: { items: { key: string }[] }) => s.items.map((i) => i.key);

describe("buildTaskRowActions", () => {
  test("an open task offers the full §8c menu, with a last, danger Delete that CONFIRMS (the ActionMenu rule has no exception)", () => {
    const spec = buildTaskRowActions({ ...T, status: "TODO", dueDate: null }, { ...h(), onMoveToTop: vi.fn() });
    expect(keys(spec)).toEqual(["edit", "link", "duplicate", "move-top", "done", "in-progress", "cancelled", "due", "delete"]);
    const del = spec.items.at(-1)!;
    expect(del.danger).toBe(true);
    expect(del.confirm).toMatchObject({ title: "Delete “Book truck”?", confirmLabel: "Delete task" });
  });

  test("Move to top is absent when the task already leads its group", () => {
    expect(keys(buildTaskRowActions({ ...T, status: "TODO", dueDate: null }, h()))).not.toContain("move-top");
  });

  test("an in-progress task offers Back to “To do” instead of Mark in progress", () => {
    const spec = buildTaskRowActions({ ...T, status: "IN_PROGRESS", dueDate: null }, h());
    expect(keys(spec)).toContain("todo");
    expect(keys(spec)).not.toContain("in-progress");
  });

  test("a done or cancelled task offers Reopen and no in-progress / cancel verbs", () => {
    for (const status of ["DONE", "CANCELLED"] as const) {
      expect(keys(buildTaskRowActions({ ...T, status, dueDate: null }, h()))).toEqual(["edit", "link", "duplicate", "reopen", "due", "delete"]);
    }
  });

  test("the status verbs call the ONE status handler with the target status", () => {
    const handlers = h();
    const spec = buildTaskRowActions({ ...T, status: "TODO", dueDate: null }, handlers);
    spec.items.find((i) => i.key === "in-progress")!.onSelect();
    spec.items.find((i) => i.key === "cancelled")!.onSelect();
    expect(handlers.onSetStatus.mock.calls).toEqual([["IN_PROGRESS"], ["CANCELLED"]]);
  });

  test("the Due submenu offers No date only when a date is set", () => {
    const sub = (due: string | null) => buildTaskRowActions({ ...T, status: "TODO", dueDate: due }, h()).items.find((i) => i.key === "due")!.children!.map((i) => i.key);
    expect(sub(null)).toEqual(["due-today", "due-tomorrow", "due-pick"]);
    expect(sub("2026-11-24T00:00:00.000Z")).toEqual(["due-today", "due-tomorrow", "due-pick", "due-clear"]);
  });

  test("the Due submenu offers the job's own days between Tomorrow and Pick a date", () => {
    const jobDays = { loadIn: "2026-11-11", show: "2026-11-12", loadOut: "2026-11-16" };
    const onSetDue = vi.fn();
    const sub = buildTaskRowActions({ ...T, status: "TODO", dueDate: null }, { ...h(), onSetDue, jobDays }).items.find((i) => i.key === "due")!.children!;
    expect(sub.map((i) => i.label)).toEqual(["Today", "Tomorrow", "Load in", "Show day", "Load out", "Pick a date…"]);
    sub[3].onSelect();
    expect(onSetDue).toHaveBeenCalledWith("show");
  });
});
