import {
  Archive, BookTemplate, ClipboardList, Copy, FileText, Lock, LockOpen, MessageCircle, Trash2, Warehouse,
} from "lucide-react";

import type { DetailHeaderProps } from "@/components/ui/detail-header";
import type { ActionItem, ActionMenuSpec } from "@/lib/primitives/types";
import type { LabelIndexEntry } from "@/lib/pdfme/container-labels";
import { getStatusIntent } from "@/lib/status-colors";
import { formatDateDayMonth, formatWeekday, formatWeekdayDayMonth } from "@/lib/formatters";
import { labelGroup } from "@/lib/warehouse-label-items";
import { ALL_PROJECT_STATUSES, nextStage, progressFor, projectStatusLabel } from "@/lib/job-lifecycle";

/**
 * Header props for the job page's `DetailHeader` (spec §6b, D92): title ·
 * status word · lock glyph with its menu; number · client · dates; one primary
 * `Advance to …`; `Documents ▾`; `Edit`; ⋯. Pure, like `warehouse-job-header.ts`:
 * every permission is decided here, and an action the caller can't take is
 * ABSENT (principle 2), never disabled.
 *
 * Permissions mirror the server exactly: a status move and Edit need
 * `project:update` (`updateStatusNative`), Duplicate and Save as template need
 * `project:create`, Unlock pricing needs `project:update` + the
 * `canUnlockPricing` audience (`unlockPricingNative`).
 */

type WarehouseDocType ="manifest" | "pull-slip" | "delivery-docket" | "return-sheet";
export type LabelDocType = "container-label" | "kit-label" | "item-label";

export interface JobHeaderInput {
  name: string;
  status: string;
  isTemplate: boolean;
  can: { update: boolean; create: boolean };
  /** Absent while the lock read loads, or when pricing is open. */
  lock?: { headline: string; detail: string; canUnlockPricing: boolean } | null;
  /** Open blocking discussions on the job (the live summary). */
  blockingCount: number;
  advancing: boolean;
  /** The version submenu (`buildVersionMenuItem`, Phase 8 fills the same shape). */
  versionItem: ActionItem | null;
  /** The label lists, `null` until Documents ▾ is first opened (the "All" entry still works). */
  labels: Record<LabelDocType, LabelIndexEntry[] | null>;
  on: {
    advance: (nextStatus: string) => void;
    useTemplate: () => void;
    edit: () => void;
    openDocument: (type: WarehouseDocType) => void;
    openLabel: (type: LabelDocType, labelId?: string) => void;
    openCallSheet: () => void;
    openTimeline: () => void;
    openFinance: () => void;
    openComments: () => void;
    openWarehouse: () => void;
    openRunsheet: () => void;
    duplicate: () => void;
    saveAsTemplate: () => void;
    cancel: () => void;
    remove: () => void;
    unlock: () => void;
  };
}

const doc = (key: string, label: string, run: () => void): ActionItem => ({ key, label, group: "documents", icon: FileText, onSelect: run });

const WAREHOUSE_DOCS: ReadonlyArray<{ type: WarehouseDocType; label: string }> = [
  { type: "manifest", label: "Manifest" },
  { type: "pull-slip", label: "Pull slip" },
  { type: "delivery-docket", label: "Delivery docket" },
  { type: "return-sheet", label: "Return sheet" },
];

/**
 * Warehouse paperwork, labels, call sheet and timeline, then a pointer to
 * Finance. A sent quote or an issued invoice is STORED bytes and is opened
 * from Finance; this menu never renders either (#987, CLAUDE.md).
 */
function jobDocumentsSpec(i: Pick<JobHeaderInput, "labels" | "on">): ActionMenuSpec {
  const { on, labels } = i;
  return {
    items: [
      ...WAREHOUSE_DOCS.map((d) => doc(d.type, d.label, () => on.openDocument(d.type))),
      labelGroup("container-labels", "Case labels", "All cases", "container-label", labels["container-label"], on.openLabel),
      labelGroup("kit-labels", "Kit labels", "All kits", "kit-label", labels["kit-label"], on.openLabel),
      labelGroup("item-labels", "Loose item labels", "All loose items", "item-label", labels["item-label"], on.openLabel),
      doc("call-sheet", "Call sheet", on.openCallSheet),
      doc("timeline", "Job timeline", on.openTimeline),
      { key: "finance-docs", label: "Quote & invoice PDFs → Finance", group: "documents", onSelect: on.openFinance },
    ],
  };
}

const CANCEL_CONFIRM = {
  title: "Cancel this job?",
  body: "The job will be marked cancelled. Reservations release and items return to inventory. You can permanently delete a cancelled job later.",
  confirmLabel: "Cancel job",
};

const DELETE_CONFIRM = {
  title: "Delete job?",
  body: "This permanently removes the job and its line items, crew assignments, and documents. This cannot be undone.",
  confirmLabel: "Delete job",
};

function dangerItems(i: JobHeaderInput): ActionItem[] {
  if (!i.can.update) return [];
  if (i.status === "CANCELLED") {
    return [{ key: "delete", label: "Delete job…", group: "danger", danger: true, icon: Trash2, onSelect: i.on.remove, confirm: DELETE_CONFIRM }];
  }
  return [{ key: "cancel", label: "Cancel job…", group: "danger", danger: true, icon: Archive, onSelect: i.on.cancel, confirm: CANCEL_CONFIRM }];
}

/**
 * The header ⋯, in §6b's order: Comments & discussion · Warehouse page ·
 * Runsheet · Version ▸ · Duplicate · Save as template, then the danger verb
 * last and red. All but the danger verb are `organise`, because the renderer
 * sorts by the fixed group order. A template has no ⋯.
 */
function jobMenuSpec(i: JobHeaderInput): ActionMenuSpec {
  if (i.isTemplate) return { items: [] };
  const comments = i.blockingCount > 0 ? `Comments & discussion · ${i.blockingCount} blocking` : "Comments & discussion";
  const items: ActionItem[] = [
    { key: "comments", label: comments, group: "organise", icon: MessageCircle, onSelect: i.on.openComments },
    { key: "warehouse", label: "Warehouse page", group: "organise", icon: Warehouse, onSelect: i.on.openWarehouse },
    { key: "runsheet", label: "Runsheet", group: "organise", icon: ClipboardList, onSelect: i.on.openRunsheet },
    ...(i.versionItem ? [i.versionItem] : []),
  ];
  if (i.can.create) {
    items.push(
      { key: "duplicate", label: "Duplicate job", group: "organise", icon: Copy, onSelect: i.on.duplicate },
      { key: "save-template", label: "Save as template", group: "organise", icon: BookTemplate, onSelect: i.on.saveAsTemplate },
    );
  }
  return { items: [...items, ...dangerItems(i)] };
}

const UNLOCK_CONFIRM = {
  title: "Unlock pricing?",
  body: "Prices, discounts, rates and tax become editable again on the live version. Documents already sent or issued keep their stored copies. Undo locks it again.",
  confirmLabel: "Unlock pricing",
};

/**
 * The lock glyph's menu. The header says who locked it and what is read-only;
 * the one verb is Unlock pricing, present only for the server's audience. It
 * always carries the Finance link, so the glyph never disappears for someone
 * who can't unlock (an empty `ActionMenu` renders nothing).
 */
function jobLockProps(i: JobHeaderInput): DetailHeaderProps["lock"] {
  if (!i.lock || i.isTemplate) return undefined;
  const items: ActionItem[] = [
    { key: "lock-finance", label: "Why is it locked?", group: "organise", icon: Lock, onSelect: i.on.openFinance },
  ];
  if (i.can.update && i.lock.canUnlockPricing) {
    items.unshift({ key: "unlock", label: "Unlock pricing", group: "edit", icon: LockOpen, onSelect: i.on.unlock, confirm: UNLOCK_CONFIRM });
  }
  return { label: i.lock.headline, summary: `${i.lock.headline}: ${i.lock.detail}`, menu: { items } };
}

function primaryFor(i: JobHeaderInput): DetailHeaderProps["primary"] {
  if (i.isTemplate) return i.can.create ? { label: "Use template", onSelect: i.on.useTemplate } : undefined;
  const next = nextStage(i.status);
  if (!next || !i.can.update) return undefined;
  return { label: `Advance to ${next.label}`, onSelect: () => i.on.advance(next.status), disabled: i.advancing };
}

/** Everything but the meta line (the component renders its client link) and the progress line's `Set status ▾`. */
export function jobHeaderProps(i: JobHeaderInput): Omit<DetailHeaderProps, "meta"> {
  const progress = i.isTemplate ? null : progressFor(i.status);
  return {
    title: i.name,
    status: i.isTemplate
      ? { label: "Template", intent: "info" }
      : { label: projectStatusLabel(i.status), intent: getStatusIntent("project", i.status) },
    lock: jobLockProps(i),
    primary: primaryFor(i),
    documents: i.isTemplate ? undefined : jobDocumentsSpec(i),
    onEdit: i.can.update ? i.on.edit : undefined,
    menu: jobMenuSpec(i),
    progress: progress ?? undefined,
    phonePrimaryBelowProgress: true,
  };
}

/**
 * `Set status ▾` entries (mockup `statusmenu`): every live status with a tick on the current one
 * (choosing it does nothing), then `Cancel job…` in red with its confirm. A cancelled job shows no
 * tick and no Cancel (its way back is any status above). The desktop link and the phone ⋯ both
 * read this (R-3.1).
 */
export function setStatusItems(status: string, onPick: (next: string) => void): ActionItem[] {
  const live: ActionItem[] = ALL_PROJECT_STATUSES.filter((s) => s !== "CANCELLED").map((s) => ({
    key: s,
    label: projectStatusLabel(s),
    group: "edit",
    current: s === status,
    onSelect: () => {
      if (s !== status) onPick(s);
    },
  }));
  if (status === "CANCELLED") return live;
  return [...live, { key: "CANCELLED", label: "Cancel job…", group: "danger", danger: true, onSelect: () => onPick("CANCELLED"), confirm: CANCEL_CONFIRM }];
}

/**
 * The phone header's single ⋯ (mockup `jobmenu`): the buttons the desktop header
 * shows inline (Edit, Set status ▾, Documents) fold into it so every action stays
 * reachable. Each is absent when the desktop one is (edit only with `project:update`;
 * Documents only on a live job). Documents entries sit flat in their own group (the
 * label lists keep their one sub-level); the danger verb stays last.
 */
export function jobPhoneMenuSpec(input: {
  props: Pick<DetailHeaderProps, "documents" | "menu" | "onEdit">;
  status: string;
  /** Present only with `project:update` (a status move needs it). */
  onSetStatus?: (next: string) => void;
}): ActionMenuSpec {
  const { props, status, onSetStatus } = input;
  const head: ActionItem[] = [];
  if (props.onEdit) head.push({ key: "edit", label: "Edit job", group: "edit", onSelect: props.onEdit });
  if (onSetStatus) {
    head.push({ key: "set-status", label: "Set status", group: "edit", onSelect: () => {}, children: setStatusItems(status, onSetStatus) });
  }
  return { items: [...head, ...(props.documents?.items ?? []), ...(props.menu?.items ?? [])] };
}

/** The phone header's one meta line: `#2341 · Confirmed · 12 Nov – 14 Nov · v3 live`. */
export function jobPhoneSummary(i: {
  projectNumber: string;
  statusLabel: string;
  start: string | null | undefined;
  end: string | null | undefined;
  liveVersionNumber?: number | null;
}): string {
  const dates = rentalDatesLabel(i.start, i.end)?.split(" · ")[0];
  return [i.projectNumber, i.statusLabel, dates, i.liveVersionNumber != null ? `v${i.liveVersionNumber} live` : null]
    .filter((p): p is string => !!p)
    .join(" · ");
}

const DAY_MS = 86_400_000;

/** Calendar days, start and end inclusive, read in local time (a hire day is a date, not 24 h). */
function inclusiveDays(start: Date, end: Date): number {
  const a = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const b = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.max(1, Math.round((b - a) / DAY_MS) + 1);
}

/** The meta line's dates: `Wed 12 – Fri 14 Nov · 3 days` (the month once when it is shared), `Wed 12 Nov · 1 day`, or null with no rental dates. */
export function rentalDatesLabel(start: string | null | undefined, end: string | null | undefined): string | null {
  const range = parseRange(start, end);
  if (!range) return null;
  const { s, e, days } = range;
  const sameMonth = s.getFullYear() === e.getFullYear() && s.getMonth() === e.getMonth();
  const from = sameMonth ? `${formatWeekday(s)} ${s.getDate()}` : formatWeekdayDayMonth(s);
  const span = days === 1 ? formatWeekdayDayMonth(s) : `${from} – ${formatWeekdayDayMonth(e)}`;
  return `${span} · ${days} ${days === 1 ? "day" : "days"}`;
}

/** The dates alone: `12 Oct – 14 Oct`, `12 Oct`, or null with no rental dates (the phone identity line, the Review's window). */
export function rentalRangeLabel(start: string | null | undefined, end: string | null | undefined): string | null {
  const range = parseRange(start, end);
  if (!range) return null;
  return range.days === 1 ? formatDateDayMonth(range.s) : `${formatDateDayMonth(range.s)} – ${formatDateDayMonth(range.e)}`;
}

/** The hire's calendar days (start and end inclusive), or null with no usable dates. */
export function rentalDayCount(start: string | null | undefined, end: string | null | undefined): number | null {
  return parseRange(start, end)?.days ?? null;
}

function parseRange(start: string | null | undefined, end: string | null | undefined) {
  if (!start) return null;
  const s = new Date(start);
  const e = end ? new Date(end) : s;
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return null;
  return { s, e, days: inclusiveDays(s, e) };
}
