"use client";

import * as React from "react";
import Link from "next/link";
import { cn, focusRing } from "@/lib/utils";

/**
 * The Overview's text links (approved direction A): quiet `text-link` words for a fact's one link (`Edit dates`,
 * `Finance ›`, `Directions ›`) and the readiness / Recent disclosures. The Now card's verbs are real buttons; these
 * are everything quieter.
 */

// `tap-area` (globals.css): a 44px hit box on a phone without changing the line.
const LINK = "tap-area inline-flex items-center gap-1 rounded-sm text-ui-text font-semibold text-link hover:underline";

/** A text link that does something on this page (opens the edit sheet, a tab). */
export const OverviewTextButton = React.forwardRef<HTMLButtonElement, React.ComponentProps<"button">>(
  function OverviewTextButton({ className, type = "button", ...rest }, ref) {
    return <button ref={ref} type={type} className={cn(LINK, focusRing, className)} {...rest} />;
  },
);

/** A text link that navigates (client-side for an in-app path). */
export function OverviewTextLink({ className, href, ...rest }: Omit<React.ComponentProps<"a">, "href"> & { href: string }) {
  return <Link href={href} className={cn(LINK, focusRing, className)} {...rest} />;
}
