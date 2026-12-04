"use client";

import * as React from "react";
import { Check, Eye, EyeOff, MessageCircle } from "lucide-react";

import { CommentThreadPanel } from "@/components/collaboration/comment-thread-panel";
import { StatusWord } from "@/components/ui/status-word";
import type { StatusValue } from "@/lib/primitives/types";
import { cn } from "@/lib/utils";
import { LineAssetsIndicator } from "./line-assets-indicator";
import type { LineItemData } from "./equipment-row-types";

/**
 * The row furniture the live Equipment page carried that the `LineRow` facts
 * do not model: the per-line discussion badge and the per-unit serial
 * indicator. Both render in the Stage cell (desktop `cells.status`), after the
 * stage word, so the row keeps one calm line. Phone ignores `cells`; the
 * RowEditorSheet slice carries both there.
 */

export interface CommentCount {
  open: number;
  total: number;
  blockingOpen: number;
}

/** Everything the comment badge needs; absent = the tab has no org/project yet. */
export interface CommentTarget {
  orgId: string;
  projectId: string;
  counts?: Record<string, CommentCount>;
}

function commentTitle(blocking: number, open: number): string {
  if (blocking > 0) return `${blocking} blocking comment${blocking === 1 ? "" : "s"}`;
  if (open > 0) return `${open} open comment${open === 1 ? "" : "s"}`;
  return "Comments";
}

/** Count + opens the discussion, as live. Quiet until the row is hovered unless it has open comments. */
export function CommentButton({
  target,
  lineId,
  targetType = "lineItem",
  touch = false,
}: {
  target: CommentTarget;
  lineId: string;
  /** `group` for a Project Group head (its thread is keyed by the group id). */
  targetType?: "lineItem" | "group";
  /** Phone sheet: always visible, with a 44 px target (no hover to reveal it). */
  touch?: boolean;
}) {
  const c = target.counts?.[lineId];
  const open = c?.open ?? 0;
  const blocking = c?.blockingOpen ?? 0;
  const count = blocking > 0 ? blocking : open;
  return (
    <CommentThreadPanel
      orgId={target.orgId}
      entityType="project"
      entityId={target.projectId}
      targetType={targetType}
      targetId={lineId}
      triggerLabel=""
    >
      <button
        type="button"
        aria-label={commentTitle(blocking, open)}
        title={commentTitle(blocking, open)}
        className={cn(
          "inline-flex shrink-0 items-center gap-0.5 rounded-sm text-caption transition-opacity hover:text-ink focus-visible:opacity-100",
          count > 0 ? (blocking > 0 ? "text-red-text" : "text-ink-2") : "text-muted",
          count === 0 && targetType === "lineItem" && !touch && "opacity-0 group-hover/row:opacity-100 pointer-coarse:opacity-100",
          touch && "min-h-11 min-w-11 justify-center gap-1 text-table-cell",
        )}
      >
        <MessageCircle className="size-3.5" aria-hidden="true" />
        {count > 0 && <span className="font-mono tabular-nums">{count}</span>}
      </button>
    </CommentThreadPanel>
  );
}

/** Stage word + discussion badge + serial indicator. */
export function StageCell({
  status,
  item,
  comments,
  kitMember,
  disableReassign,
}: {
  status?: StatusValue;
  item: LineItemData;
  comments?: CommentTarget;
  kitMember?: boolean;
  disableReassign?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {status && <StatusWord status={status} />}
      <LineAssetsIndicator
        units={item.units}
        lineAssetTag={item.asset?.assetTag}
        lineItemId={item.id}
        modelId={item.modelId}
        kitMember={kitMember}
        disableReassign={disableReassign}
      />
      {comments && <CommentButton target={comments} lineId={item.id} />}
    </span>
  );
}

/**
 * An accessory row's included circle (spec §7.2): filled when the accessory is on the job, empty on a removed one.
 * Clicking it takes an included accessory off (a DEFAULT asks for its reason first) or puts a removed one back.
 */
export function AccessoryIncludedToggle({
  included,
  label,
  onToggle,
}: {
  included: boolean;
  /** Names the action: `Remove Cable (with a reason)`, `Put Cable back`. */
  label: string;
  /** Absent = the member cannot edit the plan: a plain, non-interactive circle. */
  onToggle?: () => void;
}) {
  const circle = (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-4 shrink-0 place-items-center rounded-full border",
        included ? "border-ok bg-ok text-paper" : "border-line text-transparent",
      )}
    >
      <Check className="size-3" />
    </span>
  );
  if (!onToggle) return circle;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={included}
      onClick={onToggle}
      className="grid size-6 shrink-0 place-items-center rounded-full hover:bg-elev focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {circle}
    </button>
  );
}

/**
 * A group member's per-member eye: `shown` / `hidden` on the client's documents (the existing
 * `showInGroupOnDocs` toggle; a disclosed member prints its name and quantity, never a price).
 */
export function GroupDisclosureEye({ shown, title, onToggle }: { shown: boolean; title: string; onToggle: () => void }) {
  const Icon = shown ? Eye : EyeOff;
  return (
    <button
      type="button"
      aria-pressed={shown}
      aria-label={shown ? `Hide ${title} on documents` : `Show ${title} on documents`}
      title={shown ? "Shown under the group on documents" : "Hidden on documents"}
      onClick={onToggle}
      className={cn("inline-flex shrink-0 items-center gap-1 rounded-sm text-caption hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", shown ? "text-ink-2" : "text-muted")}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {shown ? "shown" : "hidden"}
    </button>
  );
}

/** A figure in a cell the primitive does not draw (a group's derived charge, a margin). */
export function CellFigure({ children, tone }: { children: React.ReactNode; tone?: "warn" }) {
  return <span className={cn("font-mono text-table-cell tabular-nums", tone === "warn" ? "text-warn" : "text-ink-2")}>{children}</span>;
}
