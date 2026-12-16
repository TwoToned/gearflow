"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { usePrefetchOnIntent } from "@/hooks/use-route-prefetch";

/**
 * A plain <a> that navigates via useRouter instead of Next.js <Link>.
 * Avoids the "removeChild" DOM conflict from <Link>'s internal DOM
 * manipulation interacting with Base UI's useRender composition. NEVER
 * replace with a plain <Link> for nav items (DOM crash on navigation).
 *
 * Because it is not a <Link>, Next.js never prefetches it, so it prefetches
 * itself (FEATUREDOCS/06, "Instant navigation"): the route's loading shell
 * once mounted, and the full route the moment the pointer, a touch or focus
 * shows intent, so the page's code is usually downloaded before the click.
 *
 * Modified clicks (⌘/ctrl/shift/alt, middle button) keep their native
 * open-in-new-tab behaviour.
 */
export const NavLink = React.forwardRef<
  HTMLAnchorElement,
  React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }
>(function NavLink({ href, onClick, onPointerEnter, onTouchStart, onFocus, children, ...props }, ref) {
  const router = useRouter();
  const prefetchFull = usePrefetchOnIntent(href);
  return (
    <a
      ref={ref}
      href={href}
      onPointerEnter={(e) => {
        onPointerEnter?.(e);
        prefetchFull();
      }}
      onTouchStart={(e) => {
        onTouchStart?.(e);
        prefetchFull();
      }}
      onFocus={(e) => {
        onFocus?.(e);
        prefetchFull();
      }}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        router.push(href);
      }}
      {...props}
    >
      {children}
    </a>
  );
});
