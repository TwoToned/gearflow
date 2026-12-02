"use client";

import { useState } from "react";
import { Plus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DASHBOARD_WIDGET_REGISTRY, type DashboardWidgetKind } from "@/lib/dashboard-widgets";
import { cn, focusRing } from "@/lib/utils";

/**
 * Home's Customise strip (UX Phase 11, §6c.3; the prototype's `#cust`): a
 * hairline-ruled row under the header that names the mode, hints at the
 * gestures and holds `Add widget` and `Reset layout`. Customise is entered from
 * the page ⋯ (`Customise…`, desktop only); the red primary in the header becomes
 * `Done` (`+ New job` steps aside, so there is still one primary).
 */
export function DashboardCustomizeBar({
  editing,
  availableToAdd,
  onAddWidget,
  onReset,
}: {
  /** The strip exists only while customising. */
  editing: boolean;
  availableToAdd: DashboardWidgetKind[];
  onAddWidget: (kind: DashboardWidgetKind) => void;
  onReset: () => void;
}) {
  const [addOpen, setAddOpen] = useState(false);
  if (!editing) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-[18px] gap-y-1 border-y border-line py-1.5" role="region" aria-label="Customising Home">
      <span className="text-[13px] font-semibold text-ink">Customising Home</span>
      <span className="min-w-[200px] flex-1 text-[12.5px] text-muted">
        Drag a title, or use its &#8943; (Move, Width, Hide). Changes save as you go.
      </span>
      <Popover open={addOpen} onOpenChange={setAddOpen}>
        <PopoverTrigger asChild>
          <Button variant="line">
            <Plus className="h-4 w-4" /> Add widget
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80">
          <p className="t-overline mb-2 text-muted">Add a widget</p>
          {availableToAdd.length === 0 ? (
            <p className="text-caption text-muted">Every widget is already on your board.</p>
          ) : (
            <ul className="max-h-80 space-y-1 overflow-y-auto">
              {availableToAdd.map((kind) => {
                const def = DASHBOARD_WIDGET_REGISTRY[kind];
                return (
                  <li key={kind}>
                    <button
                      type="button"
                      onClick={() => {
                        onAddWidget(kind);
                        setAddOpen(false);
                      }}
                      className={cn("w-full rounded-[var(--r)] px-2.5 py-2 text-left transition-colors hover:bg-elev", focusRing)}
                    >
                      <p className="text-[13.5px] font-medium text-ink">{def.title}</p>
                      <p className="text-caption text-muted">{def.description}</p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </PopoverContent>
      </Popover>
      <Button variant="line" onClick={onReset}>
        <RotateCcw className="h-4 w-4" /> Reset layout
      </Button>
    </div>
  );
}
