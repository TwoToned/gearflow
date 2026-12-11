"use client";

/**
 * The top of the Logistics tab (direction A, 2026-12): ONE headline that answers "is the run sorted?"
 * (`16 services over 6 days · every crew call confirmed`, or what needs you as a red link that filters
 * to Needs crew), one quiet line under it (`At <venue>, <address> · Directions · $960 on the quote`,
 * plus cost and margin when `Show cost` is on and the server sent job cost), and the verbs: `Crew n`
 * (the Crew view) or `By day` back, the page ⋯ and `+ Add`. It replaced the facts strip, the view /
 * needs toolbar and the footer totals: each fact once.
 */
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LANE_LABELS, type Lane } from "@/lib/logistics-model";
import type { TotalLine } from "@/lib/primitives/types";
import type { LogisticsHeadline } from "./day-card-model";
import { money } from "./service-cells";

function HeadlineText({ h, onNeeds }: { h: LogisticsHeadline; onNeeds: () => void }) {
  return (
    <h2 className="font-display text-[28px] font-extrabold leading-tight text-ink max-md:text-[22px]">
      {h.title}
      {h.needs && (
        <>
          {" · "}
          <button type="button" onClick={onNeeds} className="text-left text-t-out hover:underline">
            {h.needs}
          </button>
        </>
      )}
      {h.settled && ` · ${h.settled}`}
    </h2>
  );
}

export interface SiteLine {
  venue: string;
  address: string;
  directions: string | null;
}

/** `At Hurstville Entertainment Centre, 16 Macmahon St`: the venue once, the address when it says more. */
function atText(site: SiteLine): string {
  const place = [site.venue, site.address && site.address !== site.venue ? site.address : ""].filter(Boolean).join(", ");
  return place ? `At ${place}` : "";
}

/** The money words, from the ONE `logisticsTotalLines` derivation (On quote, then Cost and Margin when shown). */
function moneyWords(lines: TotalLine[]): string[] {
  return lines.flatMap((l) => {
    if (l.amount == null) return [];
    return l.label === "On quote" ? [`${money(l.amount)} on the quote`] : [`${l.label.toLowerCase()} ${money(l.amount)}`];
  });
}

function SubLine({ site, totals }: { site: SiteLine; totals: TotalLine[] }) {
  const at = atText(site);
  const words = moneyWords(totals);
  if (!at && !site.directions && words.length === 0) return null;
  const parts: ReactNode[] = [
    at,
    site.directions ? (
      <a key="dir" href={site.directions} target="_blank" rel="noopener noreferrer" className="text-link hover:underline">
        Directions
      </a>
    ) : null,
    ...words.map((w) => <span key={w} className="t-data">{w}</span>),
  ].filter(Boolean);
  return (
    <p className="text-[15px] text-ink-2 max-md:text-ui-text">
      {parts.map((p, i) => (
        <span key={i}>{i > 0 && " · "}{p}</span>
      ))}
    </p>
  );
}

export function LogisticsHeader({
  headline, onNeeds, site, totals, actions,
}: {
  /** Absent before the job has any service (the empty state says what to do). */
  headline?: LogisticsHeadline;
  onNeeds: () => void;
  site: SiteLine;
  totals: TotalLine[];
  actions: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        {headline && <HeadlineText h={headline} onNeeds={onNeeds} />}
        <SubLine site={site} totals={totals} />
      </div>
      <div className="flex items-center gap-2">{actions}</div>
    </div>
  );
}

/** `Showing Needs crew · matching "rig" · Show all`: the only trace of a filter, with its one way out. */
export function FilterNote({ lane, q, onClear }: { lane: Lane; q: string; onClear: () => void }) {
  if (lane === "all" && !q.trim()) return null;
  const what = [lane !== "all" ? LANE_LABELS[lane] : "", q.trim() ? `matching "${q.trim()}"` : ""].filter(Boolean).join(" · ");
  return (
    <p className="text-caption text-muted">
      {`Showing ${what} · `}
      <button type="button" onClick={onClear} className="text-link hover:underline">Show all</button>
    </p>
  );
}

/** The search field `Find…` (in ⋯) reveals; it stays while it holds a query. */
export function FindField({ q, onQ, autoFocus, onDone }: { q: string; onQ: (q: string) => void; autoFocus: boolean; onDone: () => void }) {
  return (
    <Input
      type="search"
      autoFocus={autoFocus}
      aria-label="Find a service or person"
      placeholder="Find a service or person"
      value={q}
      onChange={(e) => onQ(e.target.value)}
      onBlur={() => { if (!q) onDone(); }}
      className="md:max-w-sm"
    />
  );
}

/** `Crew 16` opens the Crew view; in it, `By day` comes back. */
export function ViewToggle({ view, crewCount, onView }: { view: "days" | "people"; crewCount: number; onView: (v: "days" | "people") => void }) {
  if (view === "people") {
    return <Button type="button" variant="line" size="sm" onClick={() => onView("days")}>By day</Button>;
  }
  return (
    <Button type="button" variant="line" size="sm" onClick={() => onView("people")}>
      Crew<span className="t-mono">{crewCount}</span>
    </Button>
  );
}
