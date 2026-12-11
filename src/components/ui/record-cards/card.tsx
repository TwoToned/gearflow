import * as React from "react";
import Link from "next/link";

import { cn, focusRing } from "@/lib/utils";

/**
 * The record-card kit (DESIGN.md "Record cards, one size smaller", 2026-12-11): the ONE set of pieces every card
 * surface is built from, so the scale is set here once. Home, the job Overview / Finance / Logistics / Tasks & notes /
 * Versions tabs and every record page (asset, model, kit, location, category, the People records, maintenance, test & tag) compose these;
 * none of them sets a card's padding, border, headline size or figure size itself.
 *
 * The scale, one step under the first shipped cards: a 22px headline (`t-card-headline`), a 28px figure
 * (`t-card-figure`), 14px body, 12–13px captions, 16–20px padding, a 1px border, 12–16px between cards, and small
 * buttons inside a card.
 */

/** Padding of a card's body (16px phone, 20 × 16px desktop). A flush card puts this on each of its rows instead. */
const CARD_PAD = "px-4 py-3.5 md:px-5 md:py-4";
/** Horizontal padding alone, for a flush card's rows and head. */
export const CARD_PAD_X = "px-4 md:px-5";

const TONE = {
  /** The ordinary card: hairline, card fill. */
  default: "border-line bg-card",
  /** The top card that answers "where is this, what next": a stronger hairline and the hard card shadow. */
  lead: "border-line-2 bg-card shadow-[var(--sh-card)]",
  /** A quieter card on the paper fill (a checklist, a next step). */
  inset: "border-line bg-paper-2",
} as const;

export type RecordCardTone = keyof typeof TONE;

/**
 * The card shell. `flush` drops the body padding (a card whose rows run edge to edge, with hairlines between them).
 * Rendered as a `section` with an accessible name, so a screen reader hears the same boxes a sighted reader sees.
 */
export function RecordCard({
  tone = "default",
  flush = false,
  as: Tag = "section",
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLElement> & { tone?: RecordCardTone; flush?: boolean; as?: "section" | "div" | "dl" }) {
  return (
    <Tag className={cn("min-w-0 rounded-[var(--r)] border", TONE[tone], flush ? "overflow-hidden" : CARD_PAD, className)} {...rest}>
      {children}
    </Tag>
  );
}

/** The column of cards on a page: tighter than the first cards (12px phone, 16px desktop). */
export function CardStack({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("flex w-full min-w-0 flex-col gap-3 md:gap-4", className)}>{children}</div>;
}

/** The muted word above a card's headline (`Now`, `Next`, `Quoted, incl. GST`). */
export function CardLabel({ className, children }: { className?: string; children: React.ReactNode }) {
  return <p className={cn("text-caption text-muted", className)}>{children}</p>;
}

/** A card's title (`Before the gear leaves`, `Out now`, a day): 15px, bold. */
export function CardTitle({ as: Tag = "h2", id, className, children }: { as?: "h2" | "h3"; id?: string; className?: string; children: React.ReactNode }) {
  return (
    <Tag id={id} className={cn("text-card-title font-bold text-ink", className)}>
      {children}
    </Tag>
  );
}

/**
 * The one sentence that says where the record is (`Out on Active End Of Year Concert`). The tone sits on an inner
 * span so a caller's colour never fights the size class in `cn`.
 */
export function CardHeadline({ tone, as: Tag = "h2", className, children }: { tone?: string; as?: "h2" | "p"; className?: string; children: React.ReactNode }) {
  return (
    <Tag className={cn("t-card-headline text-balance", className)}>
      <span className={tone ?? "text-ink"}>{children}</span>
    </Tag>
  );
}

/** The one big figure a money or count card leads with (`$337.15`, `0 jobs`). */
export function CardFigure({ tone, className, children }: { tone?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("t-card-figure", className)}>
      <span className={tone ?? "text-ink"}>{children}</span>
    </div>
  );
}

/** The quiet line of facts under a headline (`v2 · $337.15 incl. GST · sent 10 Dec`): 14px. */
export function CardDetail({ className, children }: { className?: string; children: React.ReactNode }) {
  return <p className={cn("text-ui-text tabular-nums text-ink-2", className)}>{children}</p>;
}

/**
 * A card with a headline on the left and its verbs on the right, wrapping under it on a narrow screen: the shape of
 * every "where is this, what next" card. The verbs are the caller's (one red primary at most, small buttons).
 */
export function CardWithVerbs({ verbs, className, children }: { verbs?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-3", className)}>
      <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-1">{children}</div>
      {verbs}
    </div>
  );
}

const NOTICE = {
  warning: "border-l-warn bg-warn-soft text-warn",
  error: "border-l-t-out bg-red-soft text-red-text",
} as const;

/**
 * A problem's own tinted card: a 3px left rule, the sentence, and its one fix. Absent when nothing is wrong: a
 * caller renders it only while there is something to say.
 */
export function NoticeCard({ tone = "warning", action, className, children }: { tone?: keyof typeof NOTICE; action?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <div role="note" className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[var(--r)] border-l-[3px] px-4 py-2.5 text-ui-text", NOTICE[tone], className)}>
      <span className="min-w-0 flex-[1_1_320px]">{children}</span>
      {action ? <span className="shrink-0">{action}</span> : null}
    </div>
  );
}

// `tap-area` (globals.css): a 44px hit box on a phone without changing the line.
const LINK = "tap-area inline-flex items-center gap-1 rounded-sm text-ui-text font-semibold text-link hover:underline";

/** A quiet text verb inside a card that does something on this page (`Edit dates`, `Finance ›`). */
export const CardTextButton = React.forwardRef<HTMLButtonElement, React.ComponentProps<"button">>(function CardTextButton(
  { className, type = "button", ...rest },
  ref,
) {
  return <button ref={ref} type={type} className={cn(LINK, focusRing, className)} {...rest} />;
});

/** A quiet text link inside a card that navigates (`Directions ›`, `Schedule ›`). */
export function CardTextLink({ className, href, ...rest }: Omit<React.ComponentProps<"a">, "href"> & { href: string }) {
  return <Link href={href} className={cn(LINK, focusRing, className)} {...rest} />;
}

/**
 * A folded line (`6 checks clear ▸`, `Recent · last change 1h ago ▸`): closed by default, detail folded, never
 * deleted. `bare` drops the card's horizontal padding (a fold outside a card).
 */
export function CardFold({ summary, bare = false, className, children }: { summary: React.ReactNode; bare?: boolean; className?: string; children: React.ReactNode }) {
  return (
    <details className={cn("group", className)}>
      <summary
        className={cn(
          "flex min-h-11 cursor-pointer list-none items-center rounded-sm text-table-cell text-muted hover:text-ink md:min-h-9 [&::-webkit-details-marker]:hidden",
          !bare && CARD_PAD_X,
          focusRing,
        )}
      >
        {summary}
        <span aria-hidden="true" className="ml-1 inline-block transition-transform group-open:rotate-90">
          ▸
        </span>
      </summary>
      {children}
    </details>
  );
}
