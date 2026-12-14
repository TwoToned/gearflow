"use client";

import * as React from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";
import { useSwipeToDismiss } from "@/hooks/use-swipe-to-dismiss";

const Sheet = SheetPrimitive.Root;
const SheetTrigger = SheetPrimitive.Trigger;
const SheetClose = SheetPrimitive.Close;
const SheetPortal = SheetPrimitive.Portal;

const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-[var(--scrim)]",
      "data-[state=open]:animate-in data-[state=closed]:animate-out",
      "data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className,
    )}
    {...props}
  />
));
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName;

const sheetVariants = cva(
  cn(
    "fixed z-50 flex flex-col gap-4 p-6 overflow-y-auto overscroll-contain",
    "bg-elev text-ink border-2 border-border shadow-[var(--sh-card),var(--lit)]",
    "transition ease-in-out duration-300",
    "data-[state=open]:animate-in data-[state=closed]:animate-out",
    "data-[state=closed]:duration-300 data-[state=open]:duration-500",
  ),
  {
    variants: {
      side: {
        top: "inset-x-0 top-0 max-h-[calc(100dvh-2rem)] rounded-b-[var(--radius)] border-t-0 border-b-border data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top",
        bottom: "inset-x-0 bottom-0 max-h-[calc(100dvh-2rem)] rounded-t-[var(--radius)] border-b-0 border-t-border data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
        left: "inset-y-0 left-0 h-full w-3/4 max-w-sm rounded-r-[var(--radius)] border-l-0 border-r-border data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left",
        right: "inset-y-0 right-0 h-full w-3/4 max-w-sm rounded-l-[var(--radius)] border-r-0 border-l-border data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
      },
    },
    defaultVariants: { side: "right" },
  },
);

interface SheetContentProps
  extends React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>,
    VariantProps<typeof sheetVariants> {}

/** Inside a bottom sheet, the header is also a grab zone (swipe down to dismiss). */
const SheetDragContext = React.createContext<React.HTMLAttributes<HTMLDivElement> | null>(null);

const SheetContent = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Content>,
  SheetContentProps
>(({ side = "right", className, children, ...props }, ref) => {
  // Swipe to dismiss, like an iOS sheet: a bottom sheet goes down (grab handle, or the body once scrolled to its top),
  // a side drawer toward its own edge. The swipe "presses" the sheet's own Close, so every consumer's onOpenChange runs
  // exactly as for the ✕. Top sheets have no swipe.
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const bottom = side === "bottom";
  const direction = side === "left" ? "left" : side === "right" ? "right" : "down";
  const { sheetRef, dragProps } = useSwipeToDismiss<HTMLDivElement>(
    () => closeRef.current?.click(),
    side !== "top",
    undefined,
    direction,
  );
  const setRefs = React.useCallback(
    (el: HTMLDivElement | null) => {
      sheetRef.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    },
    [ref, sheetRef],
  );
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content ref={setRefs} className={cn(sheetVariants({ side }), className)} {...props}>
        {bottom ? (
          <div
            {...dragProps}
            aria-hidden="true"
            className="sticky -top-6 z-10 -mx-6 -mt-6 -mb-2 flex shrink-0 cursor-grab select-none justify-center bg-elev pb-2 pt-2 active:cursor-grabbing"
          >
            <div data-slot="grab-handle" className="h-1 w-9 rounded-full bg-border" />
          </div>
        ) : null}
        <SheetPrimitive.Close
          ref={closeRef}
          className={cn(
            "absolute right-4 top-4 z-20 rounded-[8px] opacity-70 transition-opacity",
            "hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red",
            "disabled:pointer-events-none disabled:opacity-45 disabled:cursor-not-allowed",
          )}
        >
          <X className="size-4" aria-hidden="true" />
          <span className="sr-only">Close</span>
        </SheetPrimitive.Close>
        <SheetDragContext.Provider value={bottom ? dragProps : null}>{children}</SheetDragContext.Provider>
      </SheetPrimitive.Content>
    </SheetPortal>
  );
});
SheetContent.displayName = SheetPrimitive.Content.displayName;

const SheetHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => {
  const drag = React.useContext(SheetDragContext);
  return (
    <div
      ref={ref}
      {...drag}
      className={cn("flex flex-col gap-1.5 text-left", drag && "select-none", className)}
      {...props}
    />
  );
});
SheetHeader.displayName = "SheetHeader";

const SheetFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)}
    {...props}
  />
));
SheetFooter.displayName = "SheetFooter";

const SheetTitle = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Title
    ref={ref}
    className={cn("font-display font-extrabold text-[18px] tracking-tight", className)}
    {...props}
  />
));
SheetTitle.displayName = SheetPrimitive.Title.displayName;

const SheetDescription = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Description
    ref={ref}
    className={cn("text-[13.5px] text-muted", className)}
    {...props}
  />
));
SheetDescription.displayName = SheetPrimitive.Description.displayName;

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetPortal,
  SheetOverlay,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
