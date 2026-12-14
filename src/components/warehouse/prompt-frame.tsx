"use client";

import type { ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * Where a scan's question renders (docs/designs/scanner-run-mode.md §2): a `dialog` with the camera closed, a `card` in
 * the scanner's own panel with it open, so answering never means leaving the camera. ONE prompt body, two frames (the
 * same idea as `ActionMenu`'s dropdown / bottom sheet): each prompt passes the same title, body and buttons to both.
 */
export type PromptVariant = "dialog" | "card";

export function PromptFrame({ variant, title, description, children, footer, onDismiss }: {
  variant: PromptVariant;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer: ReactNode;
  /** The dialog's Escape / outside click; a card dismisses only through its own buttons. */
  onDismiss: () => void;
}) {
  if (variant === "card") {
    return (
      <section aria-label={title} className="flex flex-col gap-3 rounded-[var(--r)] border border-warn/60 bg-elev p-4">
        <div className="flex flex-col gap-1">
          <p className="text-reading-body font-semibold text-ink">{title}</p>
          {description && <p className="text-ui-text text-ink-2">{description}</p>}
        </div>
        {children}
        <div className="flex flex-wrap gap-2">{footer}</div>
      </section>
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onDismiss()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
        <DialogFooter className="flex-col sm:flex-row gap-2">{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
