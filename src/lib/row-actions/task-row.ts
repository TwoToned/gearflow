import { Ban, CalendarDays, CheckCircle2, CircleDot, Copy, Link2, MoveUp, Pencil, RotateCcw, Trash2, Undo2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec } from "@/lib/primitives/types";
import { isOpenTask } from "@/lib/project-task-groups";
import type { ProjectTaskRow, ProjectTaskStatus } from "@/lib/project-tasks";

/**
 * A task row's ⋯ (UX Phase 10, spec §8c, `taskmenu`): Edit… · Link a file or
 * line… · Duplicate · Move to top · Mark done / Reopen · Mark in progress / Back
 * to “To do” · Mark cancelled · Due ▸ · Delete. An action that does not apply is
 * ABSENT: Move to top when the task already leads its group, the in-progress /
 * cancelled verbs once it is closed, Reopen only when it is closed. Delete is
 * danger, last, and CONFIRMS (the ActionMenu rule has no exception); it also toasts
 * with an exact Undo (`restoreDeletedNative`). Every verb is an existing write.
 */
export type DueShortcut = "today" | "tomorrow" | "nextWeek" | "clear";

export interface TaskRowHandlers {
  onEdit: () => void;
  onToggleDone: () => void;
  onSetDue: (when: DueShortcut) => void;
  onDelete: () => void;
  onLink: () => void;
  onDuplicate: () => void;
  /** Absent = the task already leads its group (or the list is filtered), so there is nothing to move. */
  onMoveToTop?: () => void;
  onSetStatus: (status: ProjectTaskStatus) => void;
}

/** The shared due shortcuts (used by the row's date menu as well), `Clear` only when a date is set. */
export function dueShortcutItems(hasDue: boolean, onSetDue: (when: DueShortcut) => void): ActionItem[] {
  const items: ActionItem[] = [
    { key: "due-today", label: "Today", group: "edit", onSelect: () => onSetDue("today") },
    { key: "due-tomorrow", label: "Tomorrow", group: "edit", onSelect: () => onSetDue("tomorrow") },
    { key: "due-next-week", label: "Next week", group: "edit", onSelect: () => onSetDue("nextWeek") },
  ];
  if (hasDue) items.push({ key: "due-clear", label: "No date", group: "edit", onSelect: () => onSetDue("clear") });
  return items;
}

export function buildTaskRowActions(task: Pick<ProjectTaskRow, "status" | "dueDate" | "title">, h: TaskRowHandlers): ActionMenuSpec {
  const open = isOpenTask(task);
  const items: ActionItem[] = [
    { key: "edit", label: "Edit…", group: "edit", icon: Pencil, kbd: "E", onSelect: h.onEdit },
    { key: "link", label: "Link a file, service or line…", group: "edit", icon: Link2, onSelect: h.onLink },
    { key: "duplicate", label: "Duplicate", group: "edit", icon: Copy, onSelect: h.onDuplicate },
  ];
  if (h.onMoveToTop) items.push({ key: "move-top", label: "Move to top", group: "organise", icon: MoveUp, onSelect: h.onMoveToTop });
  items.push(
    open
      ? { key: "done", label: "Mark done", group: "organise", icon: CheckCircle2, onSelect: h.onToggleDone }
      : { key: "reopen", label: "Reopen", group: "organise", icon: RotateCcw, onSelect: h.onToggleDone },
  );
  if (open) {
    items.push(
      task.status === "IN_PROGRESS"
        ? { key: "todo", label: "Back to “To do”", group: "organise", icon: Undo2, onSelect: () => h.onSetStatus("TODO") }
        : { key: "in-progress", label: "Mark in progress", group: "organise", icon: CircleDot, onSelect: () => h.onSetStatus("IN_PROGRESS") },
      { key: "cancelled", label: "Mark cancelled", group: "organise", icon: Ban, onSelect: () => h.onSetStatus("CANCELLED") },
    );
  }
  items.push(
    { key: "due", label: "Due", group: "organise", icon: CalendarDays, onSelect: () => {}, children: dueShortcutItems(task.dueDate != null, h.onSetDue) },
    {
      key: "delete",
      label: "Delete",
      group: "danger",
      icon: Trash2,
      danger: true,
      onSelect: h.onDelete,
      confirm: { title: `Delete “${task.title}”?`, body: "The task is removed from this job. You can undo it from the toast for a few minutes.", confirmLabel: "Delete task" },
    },
  );
  return { items };
}
