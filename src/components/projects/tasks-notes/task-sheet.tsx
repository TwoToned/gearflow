"use client";

import * as React from "react";
import { Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { TaskLinkChips } from "@/components/projects/tasks-notes/task-link-chips";
import { useIsMobile } from "@/hooks/use-mobile";
import type { TaskLink } from "@/lib/task-links";
import type { ProjectTaskInput } from "@/hooks/use-project-tasks-writes";
import { formatDate } from "@/lib/formatters";
import {
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  type ProjectTaskPriority,
  type ProjectTaskRow,
  type ProjectTaskStatus,
} from "@/lib/project-tasks";
import type { Assignable } from "@/lib/row-actions/task-bulk";

const NO_ASSIGNEE = "none";

/** `Added by Sam · 6 Nov · done 8 Nov` from what the read returned; nothing when it has none. */
function historyLine(t: ProjectTaskRow): string | null {
  const parts = [
    t.createdAt ? `Added${t.createdByName ? ` by ${t.createdByName}` : ""} ${formatDate(new Date(t.createdAt))}` : null,
    t.completedAt ? `done ${formatDate(new Date(t.completedAt))}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function assigneeText(value: string, assignees: Assignable | undefined): string {
  if (value.startsWith("u:")) return assignees?.users.find((u) => u.id === value.slice(2))?.name ?? "Assigned";
  const c = value.startsWith("c:") ? assignees?.crew.find((x) => x.id === value.slice(2)) : undefined;
  if (c) return `${c.firstName} ${c.lastName}`;
  return value.startsWith("c:") ? "Assigned" : "Unassigned";
}

/** The sheet's `Linked` list (Slice E): every link, each openable and removable; nothing when there are none. */
function LinkedList({ links, onOpen, onRemove }: { links?: readonly TaskLink[]; onOpen?: (l: TaskLink) => void; onRemove?: (l: TaskLink) => void }) {
  if (!links || links.length === 0) return null;
  return (
    <div className="space-y-1">
      <p className="text-overline uppercase tracking-wide text-muted">Linked</p>
      <TaskLinkChips links={links} showAll onOpen={onOpen} onRemove={onRemove} />
    </div>
  );
}

/**
 * The task sheet (UX Phase 10, spec §8c; a Radix `Sheet`, a bottom sheet on a
 * phone): every live field (title, description, assignee from team + crew, due,
 * status, priority) plus a history line. Delete asks to confirm; its toast then
 * offers an exact Undo. A save is ONE `update` call (`useTaskActions.patch`).
 */
export function TaskSheet({
  task,
  assignees,
  onClose,
  onSave,
  onDelete,
  links,
  onOpenLink,
  onUnlink,
}: {
  /** The task to edit; absent = a NEW task with details (the list ⋯ `New task with details…`): `Add task`, no Delete. */
  task?: ProjectTaskRow;
  assignees: Assignable | undefined;
  onClose: () => void;
  onSave: (data: ProjectTaskInput) => void;
  onDelete?: () => void;
  /** This task's links (Slice E), each openable and removable. Absent = no Linked section. */
  links?: readonly TaskLink[];
  onOpenLink?: (link: TaskLink) => void;
  onUnlink?: (link: TaskLink) => void;
}) {
  const isMobile = useIsMobile();
  const draft = useTaskDraft(task);
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side={isMobile ? "bottom" : "right"} className="sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{task ? "Task" : "New task"}</SheetTitle>
          <SheetDescription>{sheetDescription(task)}</SheetDescription>
        </SheetHeader>
        <div className="space-y-3">
          <TaskFields draft={draft} assignees={assignees} />
          <LinkedList links={links} onOpen={onOpenLink} onRemove={onUnlink} />
        </div>
        <SheetFooter className="mt-2 flex-row justify-between gap-2 sm:justify-between">
          {task && onDelete ? (
            <Button type="button" variant="ghost" onClick={() => setConfirmingDelete(true)}>
              <Trash2 className="h-4 w-4" /> Delete
            </Button>
          ) : (
            <span />
          )}
          <Button type="button" disabled={!draft.title.trim()} onClick={() => onSave(draft.toInput())}>
            {task ? "Save" : "Add task"}
          </Button>
        </SheetFooter>
        {/* Delete always confirms (the ActionMenu rule has no exception); the toast then offers an exact Undo. */}
        <DeleteTaskDialog open={confirmingDelete && !!task} title={task?.title} onOpenChange={setConfirmingDelete} onDelete={onDelete} />
      </SheetContent>
    </Sheet>
  );
}

function sheetDescription(task: ProjectTaskRow | undefined): string {
  if (!task) return "Add a task with its details.";
  return historyLine(task) ?? "Edit this task.";
}

function initialAssignee(task: ProjectTaskRow | undefined): string {
  if (task?.assigneeUserId) return `u:${task.assigneeUserId}`;
  if (task?.assigneeCrewId) return `c:${task.assigneeCrewId}`;
  return NO_ASSIGNEE;
}

/** The sheet's form state; `toInput()` is the ONE shape a save sends. */
const BLANK_DRAFT = { title: "", description: "", status: "TODO" as ProjectTaskStatus, priority: "NORMAL" as ProjectTaskPriority, dueDate: "", assignee: NO_ASSIGNEE };

function initialDraft(task: ProjectTaskRow | undefined) {
  if (!task) return BLANK_DRAFT;
  return {
    title: task.title,
    description: task.description ?? "",
    status: task.status,
    priority: task.priority,
    dueDate: task.dueDate?.slice(0, 10) ?? "",
    assignee: initialAssignee(task),
  };
}

function useTaskDraft(task: ProjectTaskRow | undefined) {
  const [init] = React.useState(() => initialDraft(task));
  const [title, setTitle] = React.useState(init.title);
  const [description, setDescription] = React.useState(init.description);
  const [status, setStatus] = React.useState(init.status);
  const [priority, setPriority] = React.useState(init.priority);
  const [dueDate, setDueDate] = React.useState(init.dueDate);
  const [assignee, setAssignee] = React.useState(init.assignee);
  const toInput = (): ProjectTaskInput => ({
    title: title.trim(),
    description: description.trim() || null,
    status,
    priority,
    dueDate: dueDate || null,
    assigneeUserId: assignee.startsWith("u:") ? assignee.slice(2) : null,
    assigneeCrewId: assignee.startsWith("c:") ? assignee.slice(2) : null,
  });
  return { title, setTitle, description, setDescription, status, setStatus, priority, setPriority, dueDate, setDueDate, assignee, setAssignee, toInput };
}
type TaskDraft = ReturnType<typeof useTaskDraft>;

function TaskFields({ draft, assignees }: { draft: TaskDraft; assignees: Assignable | undefined }) {
  const { status, priority, assignee } = draft;
  return (
    <>
      <Input value={draft.title} onChange={(e) => draft.setTitle(e.target.value)} aria-label="Title" maxLength={200} className="text-base" />
      <Textarea value={draft.description} onChange={(e) => draft.setDescription(e.target.value)} placeholder="Notes…" aria-label="Description" rows={3} className="text-base" />
      <div className="grid grid-cols-2 gap-3">
        <Select value={status} onValueChange={(v) => draft.setStatus(v as ProjectTaskStatus)}>
          <SelectTrigger aria-label="Status"><SelectValue>{TASK_STATUS_LABELS[status]}</SelectValue></SelectTrigger>
          <SelectContent>{TASK_STATUSES.map((s) => <SelectItem key={s} value={s}>{TASK_STATUS_LABELS[s]}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={priority} onValueChange={(v) => draft.setPriority(v as ProjectTaskPriority)}>
          <SelectTrigger aria-label="Priority"><SelectValue>{TASK_PRIORITY_LABELS[priority]}</SelectValue></SelectTrigger>
          <SelectContent>{TASK_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{TASK_PRIORITY_LABELS[p]}</SelectItem>)}</SelectContent>
        </Select>
        <Input type="date" value={draft.dueDate} onChange={(e) => draft.setDueDate(e.target.value)} aria-label="Due date" className="text-base" />
        <Select value={assignee} onValueChange={draft.setAssignee}>
          <SelectTrigger aria-label="Assignee"><SelectValue>{assigneeText(assignee, assignees)}</SelectValue></SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_ASSIGNEE}>Unassigned</SelectItem>
            {assignees?.users.map((u) => <SelectItem key={u.id} value={`u:${u.id}`}>{u.name}</SelectItem>)}
            {assignees?.crew.map((c) => <SelectItem key={c.id} value={`c:${c.id}`}>{c.firstName} {c.lastName} (crew)</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
    </>
  );
}

function DeleteTaskDialog({ open, title, onOpenChange, onDelete }: { open: boolean; title: string | undefined; onOpenChange: (o: boolean) => void; onDelete?: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Delete “{title}”?</DialogTitle>
          <DialogDescription>The task is removed from this job. You can undo it from the toast for a few minutes.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="line" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={onDelete}>
            Delete task
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
