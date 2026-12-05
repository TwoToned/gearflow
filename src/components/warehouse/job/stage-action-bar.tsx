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
  if (isMobile) {
    return (
      <PinnedAboveBottomNav>
        <PhoneStageBar status={status} ticked={ticked} onClear={selection.clear}>{children}</PhoneStageBar>
      </PinnedAboveBottomNav>
    );
  }
  return (
    <div role="toolbar" aria-label="Stage actions" className="flex flex-wrap items-center gap-2">
      {children}
      {status && <span className="text-caption text-muted tabular-nums">{status}</span>}
      {ticked && <Button size="sm" variant="line" className="ml-auto" onClick={selection.clear}>Clear</Button>}
    </div>
  );
}

/**
 * The phone's pinned stage bar (prototype `.phoneact`): the forward verb (always the first child: a button, or
 * the Prep split) is a full-width 44px red bar, any sideways verbs sit beside it (a disabled one is hidden, as
 * in the prototype), and the hint or `n selected` is one small centred line under it.
 */
function PhoneStageBar({ status, ticked, onClear, children }: {
  status: string | undefined;
  ticked: boolean;
  onClear: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Stage actions"
      className="flex flex-col gap-1.5 rounded-[var(--r)] border border-line bg-paper px-3 pb-2 pt-2.5 shadow-[var(--sh-card)]"
    >
      <div
        className={cn(
          "flex flex-wrap items-center gap-2 [&_button]:min-h-11 [&_button]:text-[15px]",
          // The forward verb fills the row; inside the Prep split the label fills and the ▾ is a 44px square.
          "[&>*:first-child]:min-w-40 [&>*:first-child]:flex-1",
          "[&>div:first-child>button:first-child]:flex-1 [&>div:first-child>button:last-child]:w-11",
          "[&>button:not(:first-child):disabled]:hidden",
        )}
      >
        {children}
        {ticked && <Button size="icon" variant="ghost" aria-label="Clear selection" onClick={onClear}><X className="h-4 w-4" /></Button>}
      </div>
      {status && <span className={cn("text-center text-caption text-muted tabular-nums", ticked && "font-medium text-ink")}>{status}</span>}
    </div>
  );
}
