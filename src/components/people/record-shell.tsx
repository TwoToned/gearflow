"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { PageMeta } from "@/components/layout/page-meta";
import { DetailHeader, type DetailHeaderProps } from "@/components/ui/detail-header";
import { TabStrip, type TabStripItem } from "@/components/ui/tab-strip";
import { Button } from "@/components/ui/button";
import { PinnedAboveBottomNav } from "@/components/ui/bulk-bar";
import { RecordBulkProvider } from "@/components/people/record-shell-context";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import type { StatusValue } from "@/lib/primitives/types";

/**
 * The §4.2 record page shell (UX Phase 13, spec §9m.2), shared by Client, Supplier and
 * Supplier order (Crew joins it in slice 3): a `DetailHeader` (name, status word, one muted
 * identity line, `Edit` the one primary, ⋯ for the rest, red verbs last), controlled
 * underlined-word tabs with `?tab=` deep links (an unknown or panel-less key falls back to
 * Overview, the job-page rule), and a quiet context rail on every tab EXCEPT Overview (the
 * same facts Overview composes into its own columns, so nothing shows twice).
 */
export interface RecordTab extends TabStripItem {
  panel: React.ReactNode;
}

/** The tab to show: the `?tab=` value when a panel exists for it, else the first (Overview). */
export function resolveRecordTab(requested: string | null | undefined, tabs: { value: string }[]): string {
  return tabs.find((t) => t.value === requested)?.value ?? tabs[0]?.value ?? "overview";
}

function useRecordTab(tabs: { value: string }[]): [string, (next: string) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const value = resolveRecordTab(params.get("tab"), tabs);
  const set = React.useCallback(
    (next: string) => {
      const p = new URLSearchParams(params.toString());
      if (next === tabs[0]?.value) p.delete("tab");
      else p.set("tab", next);
      const qs = p.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, router, pathname, tabs],
  );
  return [value, set];
}

/** The phone identity line from the meta words (`Retail · Priya Shah · 3 jobs`): the text entries only, never a link or an address. */
function identityOf(meta: React.ReactNode[]): string {
  return meta.filter((m): m is string => typeof m === "string" && m.length > 0).join(" · ");
}

export function RecordShell({
  parent,
  title,
  status,
  meta,
  banner,
  onEdit,
  primary,
  menu,
  phoneIdentity,
  tabs,
  rail,
  phonePrimary,
}: {
  /**
   * The record a nested page sits under (an order's supplier), named in the shell's trail. The trail is the top
   * bar's (`Clients › Abu Thomas`); the page draws no second copy of it.
   */
  parent?: string;
  title: string;
  status: StatusValue;
  meta: React.ReactNode[];
  /** One quiet strip above the tabs (Archived / Merged into…). */
  banner?: React.ReactNode;
  onEdit?: () => void;
  /** The one primary action beside Edit (`Record test`), when the record has one. */
  primary?: DetailHeaderProps["primary"];
  menu?: DetailHeaderProps["menu"];
  /** The phone header's second line; absent = the meta words (`Retail · Priya Shah · 3 jobs`). It also takes this record's ⋯ into the top bar. */
  phoneIdentity?: string;
  tabs: RecordTab[];
  rail?: React.ReactNode;
  /** The sticky phone primary above the bottom nav (`Edit`); hidden while a list tab has rows ticked (its BulkBar takes the dock). */
  phonePrimary?: { label: string; onSelect: () => void };
}) {
  const isMobile = useIsMobile();
  const [bulkActive, setBulkActive] = React.useState(false);
  const [tab, setTab] = useRecordTab(tabs);
  const active = tabs.find((t) => t.value === tab) ?? tabs[0];
  const showRail = !!rail && active.value !== tabs[0].value;
  const dock = isMobile && !bulkActive ? phonePrimary : undefined;
  return (
    <RecordBulkProvider value={setBulkActive}>
    <div className="flex flex-col gap-4">
      <PageMeta title={title} parent={parent} />
      <DetailHeader title={title} status={status} meta={meta} onEdit={headerEditFor(dock, onEdit)} editAsPrimary primary={primary} menu={menu} phoneIdentity={phoneIdentity ?? identityOf(meta)} strip={banner} />
      <TabStrip items={tabs.map(({ panel: _panel, ...item }) => item)} value={active.value} onValueChange={setTab} idPrefix="rec" />
      <div className={cn("grid gap-8", showRail && "lg:grid-cols-[minmax(0,1fr)_260px]")} role="tabpanel" aria-labelledby={`rec-${active.value}`}>
        <div className="min-w-0">{active.panel}</div>
        {showRail ? <aside className="hidden text-table-cell text-ink-2 lg:block">{rail}</aside> : null}
      </div>
      {dock ? <RecordDock primary={dock} /> : null}
    </div>
    </RecordBulkProvider>
  );
}

/** A phone whose sticky bar already says `Edit` drops the header's Edit (two red Edits one screen apart). */
function headerEditFor(dock: { label: string } | undefined, onEdit: (() => void) | undefined) {
  return dock?.label === "Edit" ? undefined : onEdit;
}

/** The record's phone dock: one full-width primary pinned above the bottom nav. */
function RecordDock({ primary }: { primary: { label: string; onSelect: () => void } }) {
  return (
    <PinnedAboveBottomNav>
      <Button className="w-full" onClick={primary.onSelect}>
        {primary.label}
      </Button>
    </PinnedAboveBottomNav>
  );
}

// ─── Calm building blocks (hairlines, words, no card chrome: playbook §3.9) ──────────

/** A small overline label above a block. */
export function Overline({ children }: { children: React.ReactNode }) {
  return <div className="mb-1 text-badge font-semibold uppercase tracking-wide text-muted">{children}</div>;
}

/** The Overview's one headline: `$11,940 outstanding`, `On hire · 14 units`. */
export function Headline({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div>
      <p className="font-display text-page-title font-extrabold leading-tight text-ink">{children}</p>
      {sub ? <p className="mt-0.5 text-table-cell text-muted">{sub}</p> : null}
    </div>
  );
}

export interface HealthItem {
  key: string;
  text: React.ReactNode;
  tone?: "error" | "warning" | "neutral";
  /** The muted `Action ›` that opens the thing that fixes it. */
  action?: { label: string; onSelect: () => void };
}

/** Health rows: only what needs a look, each with its one muted action. Nothing to show = one calm line. */
export function HealthRows({ items, allClear }: { items: HealthItem[]; allClear: string }) {
  if (items.length === 0) return <p className="text-table-cell text-muted">{allClear}</p>;
  return (
    <ul className="divide-y divide-line border-y border-line">
      {items.map((i) => (
        <li key={i.key} className="flex min-h-11 items-center gap-3 py-1.5">
          <span className={cn("size-1.5 shrink-0 rounded-full", i.tone === "error" ? "bg-t-out" : i.tone === "warning" ? "bg-warn" : "bg-faint")} aria-hidden="true" />
          <span className="min-w-0 flex-1 text-table-cell text-ink">{i.text}</span>
          {i.action ? (
            <Button variant="ghost" size="sm" className="text-muted" onClick={i.action.onSelect}>
              {i.action.label} ›
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * Label / value facts in one column. A blank value is omitted, never `—`-filled, and a column with nothing set is
 * absent (never a `Nothing set.` block: a missing date or owner is the health row's job, with its fix).
 */
export function Facts({ title, facts }: { title: string; facts: { label: string; value: React.ReactNode }[] }) {
  const shown = facts.filter((f) => f.value != null && f.value !== "");
  if (shown.length === 0) return null;
  return (
    <section aria-label={title}>
      <Overline>{title}</Overline>
      <dl className="space-y-1 text-table-cell">
        {shown.map((f) => (
          <div key={f.label} className="flex gap-3">
            <dt className="w-28 shrink-0 text-muted">{f.label}</dt>
            <dd className="min-w-0 break-words text-ink">{f.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// The list tab renderer lives in `record-rows.tsx` (UX fidelity, audit P1); re-exported so every record keeps one import.
export { RecordRows, type RecordRow } from "@/components/people/record-rows";
