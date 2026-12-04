import { Ban, CalendarClock, CheckCircle2, ClipboardCheck, Play, ExternalLink, ListChecks, PackageCheck, Pencil, RotateCcw, Trash2, UserPlus, Wrench } from "lucide-react";

import type { ActionItem, ActionMenuSpec, BulkAction } from "@/lib/primitives/types";

/**
 * Maintenance list verbs (UX Phase 14, 14a-3). An omitted handler means the caller cannot do it, so the item
 * is ABSENT, never disabled. Delete is a row verb only: it removes the record and its work-order links and has
 * no exact reverse, so it carries a confirm that says so. `Mark done` (the Complete path with its Reopen) and
 * `Check off cycle` arrive with the record page (14b-3).
 */
export interface MaintenanceActionCtx {
  title: string;
  onOpen: () => void;
  onEdit?: () => void;
  /** Present only for an open job (the Complete dialog, with its exact Undo). */
  onMarkDone?: () => void;
  /** Present only for a recurring preventative job with a cycle to check off. */
  onCheckOff?: () => void;
  onReschedule?: () => void;
  onAssign?: () => void;
  onDelete?: () => void;
}

type Entry = ActionItem | false | undefined | null;
const compact = (entries: Entry[]): ActionItem[] => entries.filter((e): e is ActionItem => !!e);

export function buildMaintenanceActions(ctx: MaintenanceActionCtx): ActionMenuSpec {
  return {
    items: compact([
      { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
      ctx.onEdit && { key: "edit", label: "Edit", group: "edit", icon: Pencil, kbd: "E", onSelect: ctx.onEdit },
      ctx.onMarkDone && { key: "mark-done", label: "Mark done…", group: "edit", icon: CheckCircle2, onSelect: ctx.onMarkDone },
      ctx.onCheckOff && { key: "check-off", label: "Check off cycle…", group: "edit", icon: ListChecks, onSelect: ctx.onCheckOff },
      ctx.onReschedule && { key: "reschedule", label: "Reschedule…", group: "organise", icon: CalendarClock, onSelect: ctx.onReschedule },
      ctx.onAssign && { key: "assign", label: "Assign…", group: "organise", icon: UserPlus, onSelect: ctx.onAssign },
      ctx.onDelete && {
        key: "delete",
        label: "Delete…",
        group: "danger",
        icon: Trash2,
        danger: true,
        onSelect: ctx.onDelete,
        confirm: {
          title: `Delete ${ctx.title}?`,
          body: "This removes the maintenance record and its work-order history. Assets it was holding are released. This can't be undone.",
          confirmLabel: "Delete record",
        },
      },
    ]),
  };
}

export interface MaintenanceBulkCtx {
  onReschedule?: () => void;
  onAssign?: () => void;
}

export function buildMaintenanceBulkActions(ctx: MaintenanceBulkCtx): BulkAction[] {
  const actions: (BulkAction | false | undefined)[] = [
    ctx.onAssign && { key: "assign", label: (n) => `Assign ${n}`, group: "organise", icon: UserPlus, onSelect: ctx.onAssign },
    ctx.onReschedule && { key: "reschedule", label: (n) => `Reschedule ${n}`, group: "organise", icon: CalendarClock, onSelect: ctx.onReschedule },
  ];
  return actions.filter((a): a is BulkAction => !!a);
}

/**
 * The maintenance RECORD page's ⋯ (UX Phase 14, 14b-3): `Complete…` only on an open job, `Reopen` only on a completed
 * one, `Delete…` last in red. A verb the caller cannot do (an omitted handler) or the job's state does not allow is
 * ABSENT. Complete and Reopen each have an exact Undo, so neither carries a confirm; Delete has none and says so.
 */
export interface MaintenanceRecordCtx {
  title: string;
  /** The job's stored status. */
  status: string;
  onComplete?: () => void;
  onReopen?: () => void;
  /** The shop verbs that replaced a Status select (each with the lifecycle's exact Undo). */
  onStart?: () => void;
  onSendToQa?: () => void;
  onCancelJob?: () => void;
  onDelete?: () => void;
}

/** The shop verbs: each shows only for the one status it can move from (the server's `STEP_RULES`), and only with a handler. */
function shopVerbs(ctx: MaintenanceRecordCtx): Entry[] {
  const scheduled = ctx.status === "SCHEDULED" || !ctx.status;
  return [
    scheduled && ctx.onStart && { key: "start", label: "Start work", group: "edit", icon: Play, onSelect: ctx.onStart },
    ctx.status === "IN_PROGRESS" && ctx.onSendToQa && { key: "qa", label: "Send to QA", group: "edit", icon: ClipboardCheck, onSelect: ctx.onSendToQa },
  ];
}

export function buildMaintenanceRecordActions(ctx: MaintenanceRecordCtx): ActionMenuSpec {
  const open = ctx.status !== "COMPLETED" && ctx.status !== "CANCELLED";
  return {
    items: compact([
      ...shopVerbs(ctx),
      open && ctx.onComplete && { key: "complete", label: "Complete…", group: "edit", icon: CheckCircle2, onSelect: ctx.onComplete },
      ctx.status === "COMPLETED" && ctx.onReopen && { key: "reopen", label: "Reopen", group: "edit", icon: RotateCcw, onSelect: ctx.onReopen },
      open && ctx.onCancelJob && { key: "cancel-job", label: "Cancel job", group: "organise", icon: Ban, onSelect: ctx.onCancelJob },
      ctx.onDelete && {
        key: "delete",
        label: "Delete…",
        group: "danger",
        icon: Trash2,
        danger: true,
        onSelect: ctx.onDelete,
        confirm: {
          title: `Delete ${ctx.title}?`,
          body: "This removes the job, its parts and its work-order history. Assets it was holding are released. This can't be undone.",
          confirmLabel: "Delete job",
        },
      },
    ]),
  };
}

/** A part row's ⋯: `Mark arrived` only while it is on order; `Remove` is red and last (it has an Undo, so no confirm). */
export interface MaintenancePartCtx {
  name: string;
  arrived: boolean;
  onEdit?: () => void;
  onMarkArrived?: () => void;
  onRemove?: () => void;
}

export function buildMaintenancePartActions(ctx: MaintenancePartCtx): ActionMenuSpec {
  return {
    items: compact([
      ctx.onEdit && { key: "edit", label: "Edit", group: "edit", icon: Pencil, kbd: "E", onSelect: ctx.onEdit },
      !ctx.arrived && ctx.onMarkArrived && { key: "arrived", label: "Mark arrived", group: "edit", icon: PackageCheck, onSelect: ctx.onMarkArrived },
      ctx.onRemove && { key: "remove", label: "Remove", group: "danger", icon: Trash2, danger: true, onSelect: ctx.onRemove, confirm: { title: `Remove ${ctx.name}?`, body: "The part is taken off this job. You can undo it from the toast.", confirmLabel: "Remove part" } },
    ]),
  };
}

/** The page menu: the two dialogs that replaced the old `/maintenance/due` page. A verb with no handler is ABSENT. */
export function buildMaintenancePageMenu(ctx: { onCheckoff?: () => void; onSchedules?: () => void }): ActionMenuSpec {
  return {
    items: compact([
      ctx.onCheckoff && { key: "checkoff", label: "Check off cycle…", group: "organise", icon: ListChecks, onSelect: ctx.onCheckoff },
      ctx.onSchedules && { key: "schedules", label: "Service schedules…", group: "organise", icon: Wrench, onSelect: ctx.onSchedules },
    ]),
  };
}
