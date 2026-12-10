import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * RVLT stat — a figure in display type with a faint label (DESIGN.md §9). High-contrast
 * jump: the ONE bright stat sits at 38px/--ink, its siblings drop to 24px/--ink-2. Concrete
 * over vague ("0 double-bookings", "99.9% accounted for"), never "boost efficiency".
 */
/** The display face's digits run about 0.63em wide; 0.66 leaves a margin so a figure never touches the tile edge. */
const EM_PER_CHAR = 0.66;

/**
 * A text figure's size: the design size, or less when its characters would not fit the tile's width (`cqi` of the
 * `@container` wrapper). A non-text figure (a node) keeps the design size.
 */
function fitFigure(figure: React.ReactNode, capPx: number): React.CSSProperties | undefined {
  if (typeof figure !== "string" && typeof figure !== "number") return undefined;
  const chars = String(figure).length;
  return chars > 0 ? { fontSize: `min(${capPx}px, ${(100 / (chars * EM_PER_CHAR)).toFixed(2)}cqi)` } : undefined;
}

const Stat = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { figure: React.ReactNode; label: React.ReactNode; bright?: boolean }
>(({ className, figure, label, bright = false, ...props }, ref) => (
  <div ref={ref} className={cn("@container flex min-w-0 flex-col gap-1", className)} {...props}>
    {/* A figure never breaks mid-number (`break-all` once printed `$29,657.0` over `1` in a narrow tile): it stays on
        one line, at the design's 38px / 24px when the tile has room and smaller when it does not. */}
    <span
      className={cn(
        "block whitespace-nowrap font-display font-extrabold leading-none tracking-tight tabular-nums",
        bright ? "text-[38px] text-ink" : "text-[24px] text-ink-2",
      )}
      style={fitFigure(figure, bright ? 38 : 24)}
    >
      {figure}
    </span>
    <span className="text-[12px] text-muted">{label}</span>
  </div>
));
Stat.displayName = "Stat";

export { Stat };
