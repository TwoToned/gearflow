"use client";

import Link from "next/link";

import { RecentBlock } from "@/components/people/record-overview";
import { Block, Overline, linkBtn } from "@/components/assets/model-record/model-facts";
import { RecordChecks, type RecordCheckRow } from "@/components/assets/model-record/record-checks";
import { useFormatters } from "@/components/providers/format-provider";
import { locationHeadline, locationHealth, type LocationHealthRow, type LocationTabKey } from "@/lib/location-record";
import { cn } from "@/lib/utils";
import type { LocationDetail } from "./use-location-record";

const mapsHref = (l: LocationDetail) =>
  l.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(l.address)}` : l.latitude != null && l.longitude != null ? `https://www.google.com/maps/search/?api=1&query=${l.latitude},${l.longitude}` : null;

/** The health input from the detail read (the kit state printed is the server's derived key). */
function healthOf(l: LocationDetail): LocationHealthRow[] {
  return locationHealth({
    address: l.address ?? l.parent?.address ?? null,
    isBin: l.parent != null,
    stored: l._count.assets + l._count.bulkAssets + l._count.kits,
    labelState: l.labelState,
    fill: l.fill,
    children: l.children,
    kits: l.kits,
  });
}

/** The location's checks with each fix wired to the tab that owns it (or the labels verb). */
function locationCheckRows(rows: LocationHealthRow[], openTab: (t: LocationTabKey) => void, onLabels?: () => void): RecordCheckRow[] {
  return rows.map((r) => {
    const fix = r.fix;
    const run = fix?.tab ? () => openTab(fix.tab!) : fix?.verb === "labels" ? onLabels : undefined;
    return { ...r, action: fix && run ? { label: fix.label, onSelect: run } : null };
  });
}

/**
 * `Now`, `Last movement`, `Place`: the same three facts the rail prints on every other tab. Each says only what the
 * header can't: an empty place with no capacity has no Now (the header's `0 assets` says it), and Place is only
 * the Maps link (the header prints the address, Identity the parent).
 */
function LocationFacts({ location, className }: { location: LocationDetail; className?: string }) {
  const { formatDate } = useFormatters();
  const stored = location._count.assets + location._count.bulkAssets + location._count.kits;
  // Exact, from the server (never counted from the capped lists, which once read "1 in the building · 50 out").
  const out = location.stock.out;
  const maps = mapsHref(location);
  return (
    <div className={cn("grid gap-6 sm:grid-cols-3", className)}>
      {stored === 0 && location.capacity == null ? null : <Block title="Now">
        <p><b className="t-mono">{stored}</b> {location.capacity != null ? <><span className="text-muted">of</span> <b className="t-mono">{location.capacity}</b>{location.fill != null ? <span className="text-muted"> · {location.fill}% full</span> : null}</> : <span className="text-muted">stored here</span>}</p>
        <p className="text-muted">{stored - out} in the building · {out > 0 ? `${out} out` : "none out"}</p>
      </Block>}
      <Block title="Last movement">
        {location.lastMovement != null ? <p className="t-mono">{formatDate(new Date(location.lastMovement))}</p> : <p className="text-muted">No movement on record</p>}
      </Block>
      {maps ? (
        <Block title="Place">
          <a className={linkBtn} href={maps} target="_blank" rel="noopener noreferrer">Open in Maps ↗</a>
        </Block>
      ) : null}
    </div>
  );
}

function Identity({ location }: { location: LocationDetail }) {
  // The type is in the header; a top-level place has no "Inside" (absent, never "Top level").
  const rows: [string, React.ReactNode][] = [
    ...(location.parent ? ([["Inside", <Link key="p" className="text-link hover:underline" href={`/locations/${location.parent.id}`}>{location.parent.name}</Link>]] as [string, React.ReactNode][]) : []),
    ...(location.isDefault ? ([["Default", "New assets start here"]] as [string, React.ReactNode][]) : []),
    ...(location.tags.length ? ([["Tags", <span key="t" className="text-muted">{location.tags.join(", ")}</span>]] as [string, React.ReactNode][]) : []),
    ...(location.notes ? ([["Notes", <span key="n" className="whitespace-pre-wrap">{location.notes}</span>]] as [string, React.ReactNode][]) : []),
  ];
  if (rows.length === 0) return null;
  return (
    <section aria-label="Identity">
      <Overline>Identity</Overline>
      <dl className="space-y-0.5 text-table-cell">
        {rows.map(([k, v]) => <div key={k} className="flex gap-3"><dt className="w-24 shrink-0 text-muted">{k}</dt><dd className="min-w-0 text-ink">{v}</dd></div>)}
      </dl>
    </section>
  );
}

/**
 * Overview (§9n): the verdict and what needs a look first, then Now · Last movement · Place and Identity,
 * then Recent. No table and no rail: nothing here shows twice.
 */
export function LocationOverview({ location, openTab, onLabels }: { location: LocationDetail; openTab: (t: LocationTabKey) => void; onLabels?: () => void }) {
  const rows = healthOf(location);
  const { head, lead, blocked } = locationHeadline(rows);
  return (
    <div className="space-y-8">
      <section>
        <h2 className={cn("font-display text-page-title font-extrabold leading-tight text-ink", blocked && "text-t-out")}>{head}</h2>
        <p className="mt-0.5 text-table-cell text-muted">{lead}</p>
        <RecordChecks rows={locationCheckRows(rows, openTab, onLabels)} />
      </section>
      <LocationFacts location={location} />
      <Identity location={location} />
      <RecentBlock entityType="location" entityId={location.id} onHistory={() => openTab("history")} />
    </div>
  );
}

/** The context rail on every tab but Overview: the same three facts and Identity, hidden on a phone. */
export function LocationRail({ location }: { location: LocationDetail }) {
  return (
    <aside aria-label="Location facts" className="hidden w-64 shrink-0 space-y-5 lg:block">
      <LocationFacts location={location} className="grid-cols-1 sm:grid-cols-1" />
      <Identity location={location} />
    </aside>
  );
}
