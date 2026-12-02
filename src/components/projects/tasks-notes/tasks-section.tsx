"use client";

import * as React from "react";
import Link from "next/link";

import { ActionMenu } from "@/components/ui/action-menu";
import { BulkBar } from "@/components/ui/bulk-bar";
import { PickDueDateDialog } from "@/components/projects/tasks-notes/pick-due-date-dialog";
import { useJobDays } from "@/hooks/use-job-days";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { dueChoiceDate } from "@/lib/task-job-days";
import { Skeleton } from "@/components/ui/skeleton";
import { TaskAddRow } from "@/components/projects/tasks-notes/task-add-row";
import { TaskGroupList } from "@/components/projects/tasks-notes/task-group";
import { TaskSheet } from "@/components/projects/tasks-notes/task-sheet";
import { useSession } from "@/lib/auth-client";
import { LinkToTaskDialog } from "@/components/projects/tasks-notes/link-to-task-dialog";
import { useTaskActions } from "@/hooks/use-task-actions";
import { useTaskDueClock } from "@/hooks/use-task-due-clock";
import { useProjectTaskList } from "@/hooks/use-project-task-list";
import {
  TASK_FILTERS,
  doneGroupLabel,
  dueShortcutDate,
  groupTasks,
  reorderWithinGroup,
  type TaskFilter,
} from "@/lib/project-task-groups";
import type { ProjectTaskRow, ProjectTaskStatus } from "@/lib/project-tasks";
import type { TaskLink } from "@/lib/task-links";
import { useTaskLinkActions, useTaskLinks } from "@/hooks/use-task-links";
import { assignLabel, assignPatch, buildTaskBulkActions, type AssignTarget } from "@/lib/row-actions/task-bulk";
import type { DueShortcut } from "@/lib/row-actions/task-row";
import { isTaskOverdue } from "../../../../convex/lib/taskDue";
import { cn, focusRing } from "@/lib/utils";

/**
 * The Tasks section (UX Phase 10, spec §8c): tasks grouped by WHEN, chips
 * `Open · Mine · Done · All` and a search, an add row at the top, a Select mode with
 * the one `BulkBar`, drag to reorder within a group, and a task sheet. Every write
 * is `useTaskActions`: one toast with an exact, ids-only Undo. Overdue is the ONE
 * rule (`convex/lib/taskDue.ts`, the org's timezone); until the org's settings have
 * loaded nothing is flagged overdue (never a guess in the wrong zone).
 * Mount with `key={orgId}`: an org switch must drop the selection.
 */

const STATUS_TOASTS: Record<ProjectTaskStatus, (title: string) => [string, string]> = {
  TODO: (t) => [`Back to “To do” · “${t}”`, `Put “${t}” back`],
  IN_PROGRESS: (t) => [`In progress · “${t}”`, `Put “${t}” back`],
  DONE: (t) => [`Done · “${t}”`, `“${t}” is open again`],
  CANCELLED: (t) => [`Cancelled · “${t}”`, `“${t}” is open again`],
};

const dueLabel: Record<DueShortcut, string> = {
  today: "Due today",
  tomorrow: "Due tomorrow",
  nextWeek: "Due next week",
  clear: "Cleared the date",
  loadIn: "Due load in",
  show: "Due show day",
  loadOut: "Due load out",
  pick: "Date set",
};

function Toolbar(p: {
  filter: TaskFilter;
  onFilter: (f: TaskFilter) => void;
  search: string;
  onSearch: (s: string) => void;
  selectMode: boolean;
  onToggleSelect: () => void;
  canSelect: boolean;
  /** The list-level ⋯ (`Tasks ⋯`). */
  listMenu: ActionMenuSpec;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <div role="group" aria-label="Show tasks" className="flex items-center gap-3">
        {TASK_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            aria-pressed={p.filter === f.value}
            onClick={() => p.onFilter(f.value)}
            className={cn("rounded-sm text-ui-text [@media(pointer:coarse)]:min-h-11", p.filter === f.value ? "font-medium text-ink underline underline-offset-4" : "text-muted hover:text-ink", focusRing)}
          >
            {f.label}
          </button>
        ))}
      </div>
      <input
        value={p.search}
        onChange={(e) => p.onSearch(e.target.value)}
        placeholder="Search tasks"
        aria-label="Search tasks"
        className="min-w-[8rem] flex-1 bg-transparent py-1 text-base text-ink outline-none placeholder:text-muted md:text-ui-text"
      />
      {p.canSelect && (
        <button type="button" onClick={p.onToggleSelect} className={cn("rounded-sm text-ui-text text-muted hover:text-ink", focusRing)}>
          {p.selectMode ? "Done selecting" : "Select"}
        </button>
      )}
      <ActionMenu spec={p.listMenu} label="Tasks actions" />
    </div>
  );
}

export function TasksSection({
  projectId,
  orgId,
  onOpenLink,
  onSelectionChange,
}: {
  projectId: string;
  orgId?: string;
  onOpenLink?: (link: TaskLink) => void;
  /** The number of selected tasks, so the phone's sticky `+ Add task` can yield to the BulkBar. */
  onSelectionChange?: (count: number) => void;
}) {
  const { tasks, isLoading, refetch, assignees } = useProjectTaskList(projectId);
  const actions = useTaskActions(projectId, refetch);
  const { byTask: linksByTask } = useTaskLinks(projectId);
  const linkActions = useTaskLinkActions();
  const { now, timezone, ready } = useTaskDueClock();
  const { data: session } = useSession();
  const userId = session?.user.id;

  const [filter, setFilter] = React.useState<TaskFilter>("open");
  const [search, setSearch] = React.useState("");
  const [selectMode, setSelectMode] = React.useState(false);
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = React.useState<ProjectTaskRow | null>(null);
  const [doneOpen, setDoneOpen] = React.useState(false);
  const [linking, setLinking] = React.useState<ProjectTaskRow | null>(null);
  const [creating, setCreating] = React.useState(false);
  // `Pick a date…`: one task, or the whole selection.
  const [picking, setPicking] = React.useState<{ task: ProjectTaskRow } | { bulk: true } | null>(null);
  const jobDays = useJobDays(projectId);
  React.useEffect(() => onSelectionChange?.(selected.size), [selected.size, onSelectionChange]);

  const groups = React.useMemo(() => groupTasks(tasks, { filter, search, userId, now, timezone }), [tasks, filter, search, userId, now, timezone]);
  const byId = React.useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const allOrdered = React.useMemo(() => tasks.map((t) => t.id), [tasks]); // the read is already in sortOrder

  const overdue = (id: string) => {
    const t = byId.get(id);
    return ready && !!t && isTaskOverdue({ status: t.status, dueDate: t.dueDate ? new Date(t.dueDate).getTime() : null }, now, timezone);
  };
  const clearSelection = () => setSelected(new Set());
  const exitSelect = () => {
    setSelectMode(false);
    clearSelection();
  };

  const dayKeys = ready ? { today: dueShortcutDate("today", now, timezone), tomorrow: dueShortcutDate("tomorrow", now, timezone) } : undefined;
  const assigneesForMenus = assignees ? { users: assignees.users, crew: assignees.crew } : undefined;
  const setDue = (task: ProjectTaskRow, when: DueShortcut) => {
    const date = dueChoiceDate(when, { now, timezone, jobDays });
    if (date === undefined) return setPicking({ task });
    return actions.patch(task, { dueDate: date }, `${dueLabel[when]} · “${task.title}”`, `Put the date back on “${task.title}”`);
  };
  const listMenu: ActionMenuSpec = {
    items: [
      { key: "new-detailed", label: "New task with details…", group: "edit", onSelect: () => setCreating(true) },
      ...(tasks.length > 0 ? [{ key: "select", label: selectMode ? "Done selecting" : "Select tasks…", group: "edit" as const, onSelect: () => (selectMode ? exitSelect() : setSelectMode(true)) }] : []),
      { key: "show-done", label: filter === "done" ? "Show open tasks" : "Show done", group: "edit", onSelect: () => setFilter(filter === "done" ? "open" : "done") },
    ],
  };
  const assign = (task: ProjectTaskRow, target: AssignTarget) =>
    actions.patch(task, assignPatch(target), `${assignLabel(target, assigneesForMenus)} · “${task.title}”`, `Put the assignee back on “${task.title}”`);
  const setStatus = (task: ProjectTaskRow, status: ProjectTaskStatus) => {
    const [title, undone] = STATUS_TOASTS[status](task.title);
    return actions.patch(task, { status }, title, undone);
  };
  const duplicate = (task: ProjectTaskRow) =>
    actions.create(`${task.title} (copy)`, {
      description: task.description,
      priority: task.priority,
      dueDate: task.dueDate ? task.dueDate.slice(0, 10) : null,
      assigneeUserId: task.assigneeUserId,
      assigneeCrewId: task.assigneeCrewId,
    });
  const bulk = async (run: () => Promise<void>) => {
    await run();
    clearSelection();
  };

  const bulkActions = buildTaskBulkActions(assigneesForMenus, {
    onAssign: (t) => bulk(() => actions.bulkPatch([...selected], assignPatch(t), `Assigned ${assignLabel(t, assigneesForMenus)}`)),
    jobDays,
    onDue: (when) => {
      const date = dueChoiceDate(when, { now, timezone, jobDays });
      if (date === undefined) return setPicking({ bulk: true });
      return bulk(() => actions.bulkPatch([...selected], { dueDate: date }, dueLabel[when]));
    },
    onDone: () => bulk(() => actions.bulkPatch([...selected], { status: "DONE" }, "Done")),
    onDelete: () => bulk(() => actions.bulkRemove([...selected])),
  });

  if (isLoading) return <Skeleton className="h-40 w-full rounded-[var(--r-lg)]" />;

  return (
    <div className="space-y-3">
      <Toolbar
        filter={filter}
        onFilter={setFilter}
        search={search}
        onSearch={setSearch}
        selectMode={selectMode}
        onToggleSelect={() => (selectMode ? exitSelect() : setSelectMode(true))}
        canSelect={tasks.length > 0}
        listMenu={listMenu}
      />
      <TaskAddRow assignees={assigneesForMenus} now={now} timezone={timezone} jobDays={jobDays} onAdd={(title, extra) => void actions.create(title, extra)} />

      {tasks.length === 0 ? (
        <p className="t-micro text-muted">No tasks yet.</p>
      ) : groups.length === 0 ? (
        <p className="t-micro text-muted">Nothing matches.</p>
      ) : (
        groups.map((group) => {
          const isDone = group.key === "DONE";
          const collapsed = isDone && !doneOpen && filter !== "done";
          return (
            <section key={group.key} aria-label={group.label}>
              <h3 className="mb-1 flex items-center gap-2 text-overline uppercase tracking-wide">
                {isDone ? (
                  <button type="button" aria-expanded={!collapsed} onClick={() => setDoneOpen((o) => !o)} className={cn("text-muted hover:text-ink", focusRing)}>
                    {doneGroupLabel(group.tasks)}
                  </button>
                ) : (
                  <span className={group.key === "OVERDUE" ? "text-error" : group.key === "TODAY" ? "text-warn" : "text-muted"}>
                    {group.label} <span className="text-muted">{group.tasks.length}</span>
                  </span>
                )}
              </h3>
              {!collapsed && (
                <TaskGroupList
                  group={group}
                  reorderable={!selectMode}
                  onReorder={(activeId, overId, groupIds) => {
                    const next = reorderWithinGroup(allOrdered, groupIds, activeId, overId);
                    if (next) void actions.reorder(next);
                  }}
                  isOverdue={overdue}
                  isSelected={(id) => selected.has(id)}
                  rowProps={{ assignees: assigneesForMenus, selectMode, dayKeys, jobDays }}
                  rowHandlers={(task) => ({
                    onLink: () => setLinking(task),
                    onDuplicate: () => void duplicate(task),
                    onMoveToTop:
                      selectMode || group.tasks[0]?.id === task.id
                        ? undefined
                        : () => {
                            const ids = group.tasks.map((t) => t.id);
                            const next = reorderWithinGroup(allOrdered, ids, task.id, ids[0]);
                            if (next) void actions.reorder(next);
                          },
                    onSetStatus: (status) => void setStatus(task, status),
                    onSelectedChange: (checked) =>
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (checked) next.add(task.id);
                        else next.delete(task.id);
                        return next;
                      }),
                    onEdit: () => setEditing(task),
                    onToggleDone: () => void actions.toggleDone(task),
                    onSetDue: (when) => void setDue(task, when),
                    onAssign: (target) => void assign(task, target),
                    onDelete: () => void actions.remove(task),
                    links: linksByTask.get(task.id),
                    onOpenLink,
                  })}
                />
              )}
            </section>
          );
        })
      )}

      {tasks.length > 0 && (
        <p>
          <Link href="/my-tasks" className={cn("rounded-sm text-caption text-muted hover:text-ink hover:underline", focusRing)}>
            My tasks across every job ›
          </Link>
        </p>
      )}

      {selectMode && selected.size > 0 && <BulkBar selection={{ count: selected.size, clear: clearSelection }} actions={bulkActions} noun="task" />}

      {picking && (
        <PickDueDateDialog
          subject={"task" in picking ? `“${picking.task.title}”` : `${selected.size} tasks`}
          onClose={() => setPicking(null)}
          onPick={(day) => {
            const target = picking;
            setPicking(null);
            if ("task" in target) void actions.patch(target.task, { dueDate: day }, `Date set · “${target.task.title}”`, `Put the date back on “${target.task.title}”`);
            else void bulk(() => actions.bulkPatch([...selected], { dueDate: day }, "Date set"));
          }}
        />
      )}

      {creating && (
        <TaskSheet
          assignees={assigneesForMenus}
          onClose={() => setCreating(false)}
          onSave={(data) => {
            setCreating(false);
            const { title, ...extra } = data;
            void actions.create(title ?? "", { ...extra, status: undefined });
          }}
        />
      )}

      {linking && <LinkToTaskDialog projectId={projectId} orgId={orgId} task={linking} onClose={() => setLinking(null)} />}

      {editing && (
        <TaskSheet
          task={editing}
          assignees={assigneesForMenus}
          links={linksByTask.get(editing.id)}
          onOpenLink={onOpenLink}
          onUnlink={(l) => void linkActions.unlink(l, editing.title)}
          onClose={() => setEditing(null)}
          onSave={(data) => {
            const task = editing;
            setEditing(null);
            void actions.patch(task, data, `Saved “${data.title ?? task.title}”`, `Put “${task.title}” back`);
          }}
          onDelete={() => {
            const task = editing;
            setEditing(null);
            void actions.remove(task);
          }}
        />
      )}
    </div>
  );
}
