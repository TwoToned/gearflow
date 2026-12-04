"use client";

import * as React from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { Check, Minus } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * The one checkbox (prototype `.cb`). The VISIBLE box is a 15px square with a 4px radius, a 1.5px
 * control-line border on `paper-2`, an `ink-2` border on hover (its own or its table row's), and the
 * action-red fill with a white tick (or dash, for "some") when on. On a phone (< 860px) the box is 22px
 * with a 6px radius. The HIT region is the 44px root around it (`after:inset-0`), so the touch target
 * never grows the visible box.
 */
const Checkbox = React.forwardRef<
  React.ElementRef<typeof CheckboxPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>
>(({ className, ...props }, ref) => (
  <CheckboxPrimitive.Root
    ref={ref}
    className={cn(
      "group relative grid min-h-11 min-w-11 shrink-0 place-items-center rounded-[8px]",
      "after:absolute after:inset-0 after:rounded-none after:content-['']",
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
      "disabled:cursor-not-allowed disabled:opacity-45",
      className,
    )}
    {...props}
  >
    <span
      data-checkbox-box
      className={cn(
        "grid size-[15px] place-items-center rounded-[4px] border-[1.5px] border-input bg-paper-2 transition-[background-color,border-color]",
        "group-hover:border-ink-2 [tr:hover_&]:border-ink-2",
        "group-data-[state=checked]:border-action-red group-data-[state=checked]:bg-action-red",
        "group-data-[state=indeterminate]:border-action-red group-data-[state=indeterminate]:bg-action-red",
        "max-md:size-[22px] max-md:rounded-[6px]",
      )}
    >
      <CheckboxPrimitive.Indicator className="flex items-center justify-center text-white">
        {props.checked === "indeterminate" ? (
          <Minus className="size-[11px] max-md:size-4" strokeWidth={3} aria-hidden="true" />
        ) : (
          <Check className="size-[11px] max-md:size-4" strokeWidth={3.5} aria-hidden="true" />
        )}
      </CheckboxPrimitive.Indicator>
    </span>
  </CheckboxPrimitive.Root>
));
Checkbox.displayName = CheckboxPrimitive.Root.displayName;

export { Checkbox };
