"use client";

import { useId } from "react";
import Link from "next/link";
import { cn, focusRing } from "@/lib/utils";

/**
 * Home B's furniture (FEATUREDOCS/81): three hairline cards, quiet text links,
 * and the phone's compact row (a big figure, one line of words, ›). Shared by
 * every Home section so the cards line up and read as one page.
 */

export function HomeCard({ title, compact, children }: { title: string; compact: boolean; children: React.ReactNode }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn("flex min-w-0 flex-col rounded-[var(--r)] border border-line bg-card", compact ? "gap-2 px-4 pb-2 pt-4" : "gap-4 p-5")}
    >
      <h2 id={id} className={cn("font-display font-extrabold leading-tight text-ink", compact ? "text-[17px]" : "text-[20px]")}>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** A quiet text link (`Chase returns ›`, `Schedule ›`): 44px tall on a phone through `tap-area`. */
export function QuietLink({ href, title, className, children }: { href: string; title?: string; className?: string; children: React.ReactNode }) {
  return (
    <Link href={href} title={title} className={cn("tap-area self-start rounded-sm text-[14px] text-link hover:underline", focusRing, className)}>
      {children}
    </Link>
  );
}

const FIGURE_TONE = { neutral: "text-ink-2", warning: "text-warn", error: "text-t-out" } as const;

export type HomeTone = keyof typeof FIGURE_TONE;

/**
 * The phone's row: `57 | items late back / Their jobs have ended | ›`. A link when it has somewhere to go (then the
 * whole row is the 44px target), plain text otherwise.
 */
export function CompactRow({
  href,
  title,
  count,
  noun,
  sub,
  tone = "neutral",
}: {
  href?: string;
  /** The target's name, as the link's tooltip. */
  title?: string;
  count: string;
  noun: string;
  sub?: string;
  tone?: HomeTone;
}) {
  const body = (
    <>
      <span className={cn("text-right font-display text-[24px] font-extrabold leading-none tabular-nums", FIGURE_TONE[tone])}>{count}</span>
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold text-ink">{noun}</span>
        {sub && <span className="block text-[13px] text-muted">{sub}</span>}
      </span>
      <span aria-hidden className="text-muted">
        {href ? "›" : ""}
      </span>
    </>
  );
  const cls = "-mx-4 grid min-h-11 grid-cols-[48px_minmax(0,1fr)_12px] items-center gap-3 border-t border-line px-4 py-3";
  if (!href) return <div className={cls}>{body}</div>;
  return (
    <Link href={href} title={title} className={cn(cls, "text-ink", focusRing)}>
      {body}
    </Link>
  );
}
