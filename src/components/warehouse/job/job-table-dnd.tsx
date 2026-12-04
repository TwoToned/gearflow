"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { GripVertical } from "lucide-react";
import { ROW_GRIP_CLASS, ROW_GRIP_SPACER_CLASS } from "@/components/ui/row-grip";
import { cn } from "@/lib/utils";
import type { LineRowData, RowSelection } from "@/lib/primitives/types";
import type { JobSection } from "@/lib/warehouse-job-rows";
import { containerOfSection, dropRowIds } from "@/lib/warehouse-job-dnd";

/** Prepped: rows (and accessory rows) drag onto a case head; the Loose head takes them out of a case. */
export interface JobTableDnd {
  /** The ids to move and the target (`null` = Loose). The page runs the ONE existing move-to-case write. */
  onDrop: (rowIds: string[], toContainerId: string | null) => void;
}

const SECTION_PREFIX = "sec:";
type Cloneable = React.ReactElement<any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- opaque host element

interface DragValue {
  attributes: React.HTMLAttributes<HTMLElement>;
  listeners: Record<string, unknown> | undefined;
  setActivatorNodeRef: (el: HTMLElement | null) => void;
}
const RowDragContext = React.createContext<DragValue | null>(null);

function DraggableRow({ row, holdAnywhere, children }: { row: LineRowData; holdAnywhere: boolean; children: Cloneable }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, isDragging } = useDraggable({ id: row.id });
  const el = React.cloneElement(children, {
    ref: setNodeRef,
    className: cn(children.props.className, isDragging && "opacity-40"),
    ...(holdAnywhere ? { ...attributes, ...listeners } : {}),
  } as Record<string, unknown>);
  return <RowDragContext.Provider value={{ attributes: attributes as unknown as DragValue["attributes"], listeners, setActivatorNodeRef }}>{el}</RowDragContext.Provider>;
}

/** The grip in a row's title cell, before the chevron. Blank space for a row that cannot be dragged. */
function JobRowGrip() {
  const ctx = React.useContext(RowDragContext);
  if (!ctx) return <span aria-hidden="true" className={ROW_GRIP_SPACER_CLASS} />;
  /* eslint-disable react-hooks/refs -- dnd-kit's activator ref callback, passed through context */
  return (
    <button
      type="button"
      ref={ctx.setActivatorNodeRef}
      {...ctx.attributes}
      {...(ctx.listeners as React.HTMLAttributes<HTMLButtonElement>)}
      aria-label="Drag to move to a case"
      className={ROW_GRIP_CLASS}
    >
      <GripVertical className="size-3.5" aria-hidden="true" />
    </button>
  );
  /* eslint-enable react-hooks/refs */
}

function DroppableSection({ sectionKey, children }: { sectionKey: string; children: Cloneable }) {
  const { setNodeRef, isOver } = useDroppable({ id: `${SECTION_PREFIX}${sectionKey}` });
  return React.cloneElement(children, {
    ref: setNodeRef,
    className: cn(children.props.className, isOver && "ring-2 ring-inset ring-ok"),
  } as Record<string, unknown>);
}

/**
 * The dnd-kit side of the Prepped table. `LineRowList` is library-free (`wrapRow` / `wrapSection` /
 * `dragHandle`); this plugs a draggable into each selectable row and a droppable into each section head.
 * It decides nothing about where a drop lands: `dropRowIds` + the page's one move write do.
 */
export function JobDnd({
  dnd, sections, selection, children,
}: {
  dnd: JobTableDnd;
  sections: readonly JobSection[];
  selection: RowSelection;
  children: (wiring: {
    wrapRow: (row: LineRowData, el: React.ReactElement) => React.ReactElement;
    wrapSection: (el: React.ReactElement) => React.ReactElement;
    dragHandle: (row: LineRowData) => React.ReactNode;
  }) => React.ReactNode;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [dragging, setDragging] = React.useState<number | null>(null);
  const onStart = (e: DragStartEvent) => {
    const id = String(e.active.id);
    setDragging(selection.isSelected(id) ? Math.max(selection.count, 1) : 1);
  };
  const onEnd = (e: DragEndEvent) => {
    setDragging(null);
    const over = e.over ? String(e.over.id) : null;
    if (!over?.startsWith(SECTION_PREFIX)) return;
    const key = over.slice(SECTION_PREFIX.length);
    const ids = dropRowIds(sections, String(e.active.id), selection.selected, key);
    if (ids.length > 0) dnd.onDrop(ids, containerOfSection(key));
  };
  const wrapRow = (row: LineRowData, el: React.ReactElement) =>
    row.selectable === false ? el : <DraggableRow row={row} holdAnywhere={row.kind === "accessory"}>{el}</DraggableRow>;
  const wrapSection = (el: React.ReactElement) => {
    const key = (el as React.ReactElement<{ "data-section-id"?: string }>).props["data-section-id"];
    return key ? <DroppableSection sectionKey={key}>{el}</DroppableSection> : el;
  };
  return (
    <DndContext sensors={sensors} onDragStart={onStart} onDragEnd={onEnd} onDragCancel={() => setDragging(null)}>
      {children({ wrapRow, wrapSection, dragHandle: () => <JobRowGrip /> })}
      {/* Portalled to <body>: the page's FadeIn wrapper leaves a transform that would re-anchor a fixed overlay. */}
      {typeof document !== "undefined" &&
        createPortal(
          <DragOverlay>
            {dragging != null ? (
              <div className="rounded-[var(--r)] border border-line-2 bg-elev px-3 py-1.5 text-caption font-medium text-ink shadow-[var(--sh-card)]">
                Moving {dragging} line{dragging === 1 ? "" : "s"}
              </div>
            ) : null}
          </DragOverlay>,
          document.body,
        )}
    </DndContext>
  );
}
