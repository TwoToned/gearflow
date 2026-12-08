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
import type { TaskGroup as TaskGroupData } from "@/lib/project-task-groups";
import type { ProjectTaskRow,ProjectTaskStatus } from "@/lib/project-tasks";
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

function withMember(set: ReadonlySet<string>, id: string, present: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (present) next.add(id);
  else next.delete(id);
  return next;
}

function dayKeysFor(now: number, timezone: string | undefined) {
  return { today: dueShortcutDate("today", now, timezone), tomorrow: dueShortcutDate("tomorrow", now, timezone) };
}

function taskIsOverdue(t: ProjectTaskRow | undefined, now: number, timezone: string | undefined): boolean {
  if (!t) return false;
  return isTaskOverdue({ status: t.status, dueDate: t.dueDate ? new Date(t.dueDate).getTime() : null }, now, timezone);
}

function buildListMenu(o: { canSelect: boolean; selectMode: boolean; filter: TaskFilter; onNew: () => void; onToggleSelect: () => void; onFilter: (f: TaskFilter) => void }): ActionMenuSpec {
  const showDone = o.filter === "done";
  return {
    items: [
      { key: "new-detailed", label: "New task with details…", group: "edit", onSelect: o.onNew },
      ...(o.canSelect ? [{ key: "select", label: o.selectMode ? "Done selecting" : "Select tasks…", group: "edit" as const, onSelect: o.onToggleSelect }] : []),
      { key: "show-done", label: showDone ? "Show open tasks" : "Show done", group: "edit", onSelect: () => o.onFilter(showDone ? "open" : "done") },
    ],
  };
}

function MyTasksLink({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <p>
      <Link href="/my-tasks" className={cn("rounded-sm text-caption text-muted hover:text-ink hover:underline", focusRing)}>
        My tasks across every job ›
      </Link>
    </p>
  );
}

function GroupHeading(p: { group: TaskGroupData; collapsed: boolean; onToggleDone: () => void }) {
  const { group, collapsed } = p;
  const tone = group.key === "OVERDUE" ? "text-red-text" : group.key === "TODAY" ? "text-warn" : "text-muted";
  return (
    <h3 className="mb-1 flex items-center gap-2 text-overline uppercase tracking-wide">
      {group.key === "DONE" ? (
        <button type="button" aria-expanded={!collapsed} onClick={p.onToggleDone} className={cn("text-muted hover:text-ink", focusRing)}>
          {doneGroupLabel(group.tasks)}
        </button>
      ) : (
        <span className={tone}>
          {group.label} <span className="text-muted">{group.tasks.length}</span>
        </span>
      )}
    </h3>
  );
}

/** The overlays a task row can open: pick a date, the new/edit sheets, link to a task. */
function TasksOverlays(p: {
  projectId: string;
  orgId?: string;
  picking: { task: ProjectTaskRow } | { bulk: true } | null;
  creating: boolean;
  linking: ProjectTaskRow | null;
  editing: ProjectTaskRow | null;
  selected: ReadonlySet<string>;
  assignees: React.ComponentProps<typeof TaskSheet>["assignees"];
  links: TaskLink[] | undefined;
  onOpenLink?: (link: TaskLink) => void;
  actions: ReturnType<typeof useTaskActions>;
  linkActions: ReturnType<typeof useTaskLinkActions>;
  bulk: (run: () => Promise<void>) => Promise<void>;
  close: { picking: () => void; creating: () => void; linking: () => void; editing: () => void };
}) {
  const { picking, editing, actions } = p;
  return (
    <>
      {picking && (
        <PickDueDateDialog
          subject={"task" in picking ? `“${picking.task.title}”` : `${p.selected.size} tasks`}
          onClose={p.close.picking}
          onPick={(day) => {
            p.close.picking();
            if ("task" in picking) void actions.patch(picking.task, { dueDate: day }, `Date set · “${picking.task.title}”`, `Put the date back on “${picking.task.title}”`);
            else void p.bulk(() => actions.bulkPatch([...p.selected], { dueDate: day }, "Date set"));
          }}
        />
      )}
      {p.creating && (
        <TaskSheet
          assignees={p.assignees}
          onClose={p.close.creating}
          onSave={(data) => {
            p.close.creating();
            const { title, ...extra } = data;
            void actions.create(title ?? "", { ...extra, status: undefined });
          }}
        />
      )}
      {p.linking && <LinkToTaskDialog projectId={p.projectId} orgId={p.orgId} task={p.linking} onClose={p.close.linking} />}
      {editing && (
        <TaskSheet
          task={editing}
          assignees={p.assignees}
          links={p.links}
          onOpenLink={p.onOpenLink}
          onUnlink={(l) => void p.linkActions.unlink(l, editing.title)}
          onClose={p.close.editing}
          onSave={(data) => {
            p.close.editing();
            void actions.patch(editing, data, `Saved “${data.title ?? editing.title}”`, `Put “${editing.title}” back`);
          }}
          onDelete={() => {
            p.close.editing();
            void actions.remove(editing);
          }}
        />
      )}
    </>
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

  const overdue = (id: string) => ready && taskIsOverdue(byId.get(id), now, timezone);
  const clearSelection = () => setSelected(new Set());
  const exitSelect = () => {
    setSelectMode(false);
    clearSelection();
  };

  const dayKeys = ready ? dayKeysFor(now, timezone) : undefined;
  const assigneesForMenus = assignees ? { users: assignees.users, crew: assignees.crew } : undefined;
  const setDue = (task: ProjectTaskRow, when: DueShortcut) => {
    const date = dueChoiceDate(when, { now, timezone, jobDays });
    if (date === undefined) return setPicking({ task });
    return actions.patch(task, { dueDate: date }, `${dueLabel[when]} · “${task.title}”`, `Put the date back on “${task.title}”`);
  };
  const toggleSelect = () => (selectMode ? exitSelect() : setSelectMode(true));
  const listMenu = buildListMenu({
    canSelect: tasks.length > 0,
    selectMode,
    filter,
    onNew: () => setCreating(true),
    onToggleSelect: toggleSelect,
    onFilter: setFilter,
  });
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
  const reorderIn = (groupIds: string[], activeId: string, overId: string) => {
    const next = reorderWithinGroup(allOrdered, groupIds, activeId, overId);
    if (next) void actions.reorder(next);
  };
  const moveToTop = (group: TaskGroupData, taskId: string) => {
    const ids = group.tasks.map((t) => t.id);
    reorderIn(ids, taskId, ids[0]);
  };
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
        onToggleSelect={toggleSelect}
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
          const collapsed = group.key === "DONE" && !doneOpen && filter !== "done";
          return (
            <section key={group.key} aria-label={group.label}>
              <GroupHeading group={group} collapsed={collapsed} onToggleDone={() => setDoneOpen((o) => !o)} />
              {!collapsed && (
                <TaskGroupList
                  group={group}
                  reorderable={!selectMode}
                  onReorder={(activeId, overId, groupIds) => reorderIn(groupIds, activeId, overId)}
                  isOverdue={overdue}
                  isSelected={(id) => selected.has(id)}
                  rowProps={{ assignees: assigneesForMenus, selectMode, dayKeys, jobDays }}
                  rowHandlers={(task) => ({
                    onLink: () => setLinking(task),
                    onDuplicate: () => void duplicate(task),
                    onMoveToTop: selectMode || group.tasks[0]?.id === task.id ? undefined : () => moveToTop(group, task.id),
                    onSetStatus: (status) => void setStatus(task, status),
                    onSelectedChange: (checked) => setSelected((prev) => withMember(prev, task.id, checked)),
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

      <MyTasksLink show={tasks.length > 0} />

      <BulkBar selection={{ count: selectMode ? selected.size : 0, clear: clearSelection }} actions={bulkActions} noun="task" />


      <TasksOverlays
        projectId={projectId}
        orgId={orgId}
        picking={picking}
        creating={creating}
        linking={linking}
        editing={editing}
        selected={selected}
        assignees={assigneesForMenus}
        links={editing ? linksByTask.get(editing.id) : undefined}
        onOpenLink={onOpenLink}
        actions={actions}
        linkActions={linkActions}
        bulk={bulk}
        close={{ picking: () => setPicking(null), creating: () => setCreating(false), linking: () => setLinking(null), editing: () => setEditing(null) }}
      />
    </div>
  );
}
