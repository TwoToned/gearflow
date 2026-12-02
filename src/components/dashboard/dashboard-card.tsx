"use client";

import { forwardRef, useRef, useState } from "react";
import Link from "next/link";
import { GripVertical, X } from "lucide-react";
import { cn, focusRing } from "@/lib/utils";
import type { DashboardLink } from "@/lib/dashboard-links";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { ActionMenu } from "@/components/ui/action-menu";
import { HEADER_ACTION_TAP, WidgetEditModeContext, WidgetHeaderContext } from "@/components/dashboard/widget-chrome";

export interface DashboardCardProps {
  /** Title in the header. In Customise mode the header is also the drag handle. */
  title: string;
  /** Customise mode: the drag handle and the Hide button only exist in it (the
   *  resize corner is hidden in CSS outside it, via `data-edit-mode`, because
   *  react-grid-layout always mounts that node). */
  editMode: boolean;
  onRemove?: () => void;
  /** Customise: the title is focusable (Up/Down move it, Enter opens the ⋯, Delete hides it) and the ⋯ holds Move / Width / Hide. */
  menu?: ActionMenuSpec;
  onMoveKey?: (dir: -1 | 1) => void;
  /** A stat tile is a number, not a list: no header outside Customise mode. */
  bare?: boolean;
  /** `View all ›` target, already gated by the caller (absent when the role can't open it). */
  viewAll?: DashboardLink;
  /** The widget's own content. NOT passed as `children`: react-grid-layout's
   *  `Resizable` clones this element and MERGES its resize handle into
   *  `props.children`, so `children` is reserved for what RGL injects. */
  widget: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

type TitleKeyCtx = Pick<DashboardCardProps, "editMode" | "onRemove" | "onMoveKey"> & { menuRef: React.RefObject<HTMLSpanElement | null> };

/** Customise: Up/Down move the widget, Enter opens its ⋯, Delete hides it. */
function handleTitleKey(e: React.KeyboardEvent, { editMode, onMoveKey, onRemove, menuRef }: TitleKeyCtx) {
  if (!editMode) return;
  const act: Record<string, () => void> = {
    ArrowUp: () => onMoveKey?.(-1),
    ArrowDown: () => onMoveKey?.(1),
    Enter: () => menuRef.current?.querySelector("button")?.click(),
    Delete: () => onRemove?.(),
    Backspace: () => onRemove?.(),
  };
  if (!Object.hasOwn(act, e.key)) return;
  e.preventDefault();
  act[e.key]();
}

/** The header's right side: the widget's own action slot, `View all ›`, and in Customise the ⋯ (or a bare Hide). */
function HeaderActions({
  title,
  editMode,
  onRemove,
  menu,
  viewAll,
  actionRef,
  menuRef,
}: Pick<DashboardCardProps, "title" | "editMode" | "onRemove" | "viewAll" | "menu"> & {
  actionRef: (el: HTMLElement | null) => void;
  menuRef: React.RefObject<HTMLSpanElement | null>;
}) {
  return (
    <span className="ml-auto flex items-center gap-3">
      <span ref={actionRef} className="flex items-center" />
      {viewAll && !editMode && (
        <Link
          href={viewAll.href}
          title={viewAll.tip}
          className={cn(HEADER_ACTION_TAP, "whitespace-nowrap rounded-sm text-[12.5px] font-semibold text-muted hover:text-ink", focusRing)}
        >
          View all ›
        </Link>
      )}
      {editMode && menu && (
        <span ref={menuRef} onMouseDown={(e) => e.stopPropagation()}>
          <ActionMenu spec={menu} label={`${title} options`} />
        </span>
      )}
      {editMode && onRemove && !menu && (
        <button
          type="button"
          aria-label={`Hide ${title}`}
          onClick={onRemove}
          className={cn("touch-target flex items-center justify-center rounded-full p-1 text-muted hover:text-t-out", focusRing)}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </span>
  );
}

/**
 * The one shell every Home widget renders in (UX Phase 11, §6c.2): a hairline
 * top rule, a 13 px/600 title, a muted mono count and a quiet `View all ›`. No
 * card, no border box, no shadow. `forwardRef` + spreading `...rest` is
 * required, not decorative: react-grid-layout's `GridItem` clones this element
 * to attach its position `ref`/`style`/`className` and drag handlers to the
 * root node.
 */
function CardHeader({
  title,
  editMode,
  onRemove,
  menu,
  onMoveKey,
  viewAll,
  countRef,
  actionRef,
}: Pick<DashboardCardProps, "title" | "editMode" | "onRemove" | "viewAll" | "menu" | "onMoveKey"> & {
  countRef: (el: HTMLElement | null) => void;
  actionRef: (el: HTMLElement | null) => void;
}) {
  const menuRef = useRef<HTMLSpanElement>(null);
  const onTitleKey = (e: React.KeyboardEvent) => handleTitleKey(e, { editMode, onMoveKey, onRemove, menuRef });
  return (
    <div
      className={cn(
        "flex min-h-[26px] items-center gap-2",
        editMode && "dashboard-drag-handle -mx-1.5 cursor-grab rounded-md px-1.5 hover:bg-paper-2 active:cursor-grabbing",
      )}
    >
      {editMode && <GripVertical className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden />}
      <h2
        className={cn("truncate text-[13px] font-semibold text-ink", editMode && cn("rounded-sm", focusRing))}
        tabIndex={editMode ? 0 : undefined}
        onKeyDown={onTitleKey}
        aria-label={editMode ? `${title}. Arrow up or down moves it, Enter opens its menu, Delete hides it.` : undefined}
      >
        {title}
      </h2>
      {/* Muted, not faint: the count is real text and must pass WCAG AA contrast (harness-a11y). */}
      <span ref={countRef} className="font-mono text-[11.5px] font-medium text-muted tabular-nums" />
      <HeaderActions title={title} editMode={editMode} onRemove={onRemove} menu={menu} viewAll={viewAll} actionRef={actionRef} menuRef={menuRef} />
    </div>
  );
}

export const DashboardCard = forwardRef<HTMLDivElement, DashboardCardProps>(function DashboardCard(
  { title, editMode, onRemove, menu, onMoveKey, bare = false, viewAll, widget, className, style, children, ...rest },
  ref,
) {
  const [countEl, setCountEl] = useState<HTMLElement | null>(null);
  const [actionEl, setActionEl] = useState<HTMLElement | null>(null);
  return (
    <div
      ref={ref}
      data-edit-mode={editMode || undefined}
      className={cn("dashboard-widget-card relative flex h-full flex-col border-t border-line pt-2.5", className)}
      style={style}
      {...rest}
    >
      {(editMode || !bare) && (
        <CardHeader title={title} editMode={editMode} onRemove={onRemove} menu={menu} onMoveKey={onMoveKey} viewAll={viewAll} countRef={setCountEl} actionRef={setActionEl} />
      )}
      {/* Scroll stays for a widget whose content genuinely overflows (an open-ended feed);
          only the native scrollbar chrome is hidden, the app's existing convention. */}
      <div className="min-h-0 flex-1 overflow-auto pt-1.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <WidgetEditModeContext.Provider value={editMode}>
          <WidgetHeaderContext.Provider value={{ count: countEl, action: actionEl }}>{widget}</WidgetHeaderContext.Provider>
        </WidgetEditModeContext.Provider>
      </div>
      {children}
    </div>
  );
});
