import { Ban, CalendarDays, CheckCircle2, CircleDot, Copy, Link2, MoveUp, Pencil, RotateCcw, Trash2, Undo2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec } from "@/lib/primitives/types";
import { isOpenTask } from "@/lib/project-task-groups";
import { jobDayEntries, type DueChoice, type JobDays } from "@/lib/task-job-days";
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
export type DueShortcut = DueChoice;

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
  /** The job's own days, for the Due submenu; absent = no job-day choices. */
  jobDays?: JobDays;
}

/**
 * The shared due choices (the row's date menu uses them too), in the prototype's order:
 * Today · Tomorrow · the job's own days (`Load in`, `Show day`, `Load out`, only those the job has) ·
 * Pick a date… · No date (only when a date is set).
 */
export function dueShortcutItems(hasDue: boolean, onSetDue: (when: DueShortcut) => void, jobDays?: JobDays): ActionItem[] {
  const items: ActionItem[] = [
    { key: "due-today", label: "Today", group: "edit", onSelect: () => onSetDue("today") },
    { key: "due-tomorrow", label: "Tomorrow", group: "edit", onSelect: () => onSetDue("tomorrow") },
    ...jobDayEntries(jobDays).map((e) => ({ key: `due-${e.key}`, label: e.label, group: "edit" as const, onSelect: () => onSetDue(e.key) })),
    { key: "due-pick", label: "Pick a date…", group: "edit", onSelect: () => onSetDue("pick") },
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
    { key: "due", label: "Due", group: "organise", icon: CalendarDays, onSelect: () => {}, children: dueShortcutItems(task.dueDate != null, h.onSetDue, h.jobDays) },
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
