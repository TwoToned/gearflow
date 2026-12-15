"use client";

import { useId } from "react";
import Link from "next/link";
import { cn, focusRing } from "@/lib/utils";
import { CardTitle, RecordCard } from "@/components/ui/record-cards/card";

/**
 * Home B's furniture (FEATUREDOCS/81) on the record-card kit: three hairline cards and the phone's compact row (the
 * count leading one line of words, ›). Shared by every Home section so the cards line up and read as one page; quiet
 * links are the kit's `CardTextLink`.
 */

export function HomeCard({ title, compact, children }: { title: string; compact: boolean; children: React.ReactNode }) {
  const id = useId();
  return (
    <RecordCard aria-labelledby={id} className={cn("flex flex-col", compact ? "gap-2 pb-2" : "gap-3")}>
      <CardTitle id={id}>{title}</CardTitle>
      {children}
    </RecordCard>
  );
}

const FIGURE_TONE = { neutral: "text-ink-2", warning: "text-warn", error: "text-t-out" } as const;

export type HomeTone = keyof typeof FIGURE_TONE;

/**
 * The phone's row: `57 items late back / Their jobs have ended  ›`. The count leads the first line of words, in the
 * same line box, so it can never float in a gutter beside a two-line label (it did: a right-aligned 40px column,
 * centred against the label, read as detached from its row). A link when it has somewhere to go (then the whole row is
 * the 44px target), plain text otherwise.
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
      <span className="min-w-0">
        <span className="block text-ui-text font-semibold text-ink">
          <span className={cn("font-display font-extrabold tabular-nums", FIGURE_TONE[tone])}>{count}</span> {noun}
        </span>
        {sub && <span className="block text-caption text-muted">{sub}</span>}
      </span>
      <span aria-hidden className="text-muted">
        {href ? "›" : ""}
      </span>
    </>
  );
  const cls = "-mx-4 grid min-h-11 grid-cols-[minmax(0,1fr)_12px] items-center gap-3 border-t border-line px-4 py-2.5";
  if (!href) return <div className={cls}>{body}</div>;
  return (
    <Link href={href} title={title} className={cn(cls, "text-ink", focusRing)}>
      {body}
    </Link>
  );
}
