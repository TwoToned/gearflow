"use client";

import * as React from "react";
import { Archive, Flag, Package, Search, Truck, Undo2, type LucideIcon } from "lucide-react";
import type { StageFilterOption } from "@/components/ui/stage-filter";
import { SCROLL_CLIP_FADE, useScrollClip } from "@/hooks/use-scroll-clip";
import { cn } from "@/lib/utils";

const ICONS: Record<string, LucideIcon> = {
  pick: Search, prepped: Package, out: Truck, returned: Undo2, deprepped: Archive, closeout: Flag,
};

/** Scrolls the active stage into view, sideways only: never scrolls the page to the strip. */
function useActiveInView(rowEl: HTMLDivElement | null, refs: React.RefObject<(HTMLButtonElement | null)[]>, active: number) {
  React.useEffect(() => {
    const btn = refs.current[active];
    if (!rowEl || !btn) return;
    const { offsetLeft, offsetWidth } = btn;
    if (offsetLeft < rowEl.scrollLeft || offsetLeft + offsetWidth > rowEl.scrollLeft + rowEl.clientWidth) {
      rowEl.scrollTo({ left: Math.max(0, offsetLeft - (rowEl.clientWidth - offsetWidth) / 2) });
    }
  }, [rowEl, refs, active]);
}

/**
 * The job's stage strip (spec §9.2, prototype `.steps`): an icon, a mono count and the stage word per stage,
 * the active one underlined, the stages before it counted green, and a thin progress bar under the row
 * (`progress` 0..1: the share of lines that have left To pick). Close-out is last and carries no count.
 * Controlled (the page keeps the stage in the URL). Scrolls sideways on a phone, its cut edge fading (never a stage
 * cut to a bare icon) and the active stage scrolled into view; arrow keys move focus.
 */
export function JobStageStrip({
  options, value, onChange, progress, label = "Job stage",
}: {
  options: StageFilterOption[];
  value: string;
  onChange: (key: string) => void;
  progress: number;
  label?: string;
}) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const active = options.findIndex((o) => o.key === value);
  const [rowEl, setRowEl] = React.useState<HTMLDivElement | null>(null);
  const clipped = useScrollClip(rowEl, "x");
  useActiveInView(rowEl, refs, active);
  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    const last = options.length - 1;
    const to = e.key === "ArrowRight" ? (i === last ? 0 : i + 1) : e.key === "ArrowLeft" ? (i === 0 ? last : i - 1) : e.key === "Home" ? 0 : e.key === "End" ? last : -1;
    if (to < 0) return;
    e.preventDefault();
    refs.current[to]?.focus();
  };
  return (
    <div className="relative">
      <div ref={setRowEl} role="toolbar" aria-label={label} className={cn("no-scrollbar flex items-center gap-5 overflow-x-auto border-b border-line", clipped && SCROLL_CLIP_FADE.x)}>
        {options.map((o, i) => {
          const on = o.key === value;
          const Icon = ICONS[o.key] ?? Package;
          return (
            <button
              key={o.key}
              ref={(el) => { refs.current[i] = el; }}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(o.key)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={cn(
                "inline-flex min-h-11 shrink-0 snap-center items-center gap-2 whitespace-nowrap border-b-2 border-transparent px-0.5 text-table-cell font-semibold outline-none",
                "focus-visible:ring-2 focus-visible:ring-red",
                on ? "border-red text-ink" : "text-muted hover:text-ink",
              )}
            >
              <Icon aria-hidden="true" className="size-4" />
              {o.key !== "closeout" && (
                <span className={cn("t-mono text-[15px] font-bold tabular-nums", on ? "text-warn" : i < active ? "text-ok" : "text-ink-2")}>{o.count}</span>
              )}
              {o.label}
            </button>
          );
        })}
      </div>
      <div aria-hidden="true" className="absolute inset-x-0 -bottom-px h-0.5 bg-transparent">
        <i className="block h-full bg-ok/60" style={{ width: `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%` }} />
      </div>
    </div>
  );
}

/** The share of lines that have left To pick (derived from the strip's own counts, never stored). */
export function stageProgress(counts: { pick: number; prepped: number; out: number; returned: number; deprepped: number }): number {
  const total = counts.pick + counts.prepped + counts.out + counts.returned + counts.deprepped;
  return total === 0 ? 0 : (total - counts.pick) / total;
}
