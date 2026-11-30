"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PinnedAboveBottomNav } from "@/components/ui/bulk-bar";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import type { RowSelection } from "@/lib/primitives/types";

/** The idle hint: one string, or one per form factor (`drag a line onto a case` is a desktop gesture). */
export type StageHint = string | { desktop: string; phone: string };

/** The idle hint for this form factor (a phone says `tick lines`, never `select lines`). */
function idleText(hint: StageHint | undefined, isMobile: boolean): string | undefined {
  if (!hint) return undefined;
  if (typeof hint === "string") return isMobile ? hint.replace("select lines", "tick lines") : hint;
  return isMobile ? hint.phone : hint.desktop;
}

/**
 * The stage verbs row (spec §9.2, §9.4, prototype toolbar 2): ALWAYS present above the table so a packer can
 * `Deploy all · 18` in one tap with nothing ticked; with rows ticked the same verbs act on the selection and
 * a `n selected` hint (and Clear) appear. On a phone it is pinned above the bottom nav (the dock `BulkBar`
 * uses), so the stage verb is always one thumb away. Verbs are children (buttons); `hint` is the muted idle
 * text (`select lines, or scan`).
 */
export function StageActionBar({
  selection, hint, selectedNote, children,
}: {
  selection: Pick<RowSelection, "count" | "clear">;
  /** Idle hint, shown while nothing is ticked. */
  hint?: StageHint;
  /** Appended to `n selected` (e.g. the Prep verb's `+ 2 accessories` note). */
  selectedNote?: string;
  children: React.ReactNode;
}) {
  const isMobile = useIsMobile();
  const ticked = selection.count > 0;
  const status = ticked ? `${selection.count} selected${selectedNote ? ` · ${selectedNote}` : ""}` : idleText(hint, isMobile);
  const bar = (
    <div
      role="toolbar"
      aria-label="Stage actions"
      className={cn(
        "flex flex-wrap items-center gap-2",
        isMobile && "rounded-[var(--r)] border-2 border-line-2 bg-elev px-3 py-2 shadow-[var(--sh-card)] [&_button]:min-h-11",
      )}
    >
      {children}
      {status && <span className={cn("text-caption text-muted tabular-nums", isMobile && ticked && "font-medium text-ink")}>{status}</span>}
      {ticked && (isMobile ? (
        <Button size="icon" variant="ghost" className="ml-auto" aria-label="Clear selection" onClick={selection.clear}><X className="h-4 w-4" /></Button>
      ) : (
        <Button size="sm" variant="line" className="ml-auto" onClick={selection.clear}>Clear</Button>
      ))}
    </div>
  );
  return isMobile ? <PinnedAboveBottomNav>{bar}</PinnedAboveBottomNav> : bar;
}
