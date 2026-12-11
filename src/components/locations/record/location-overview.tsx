"use client";

import type * as React from "react";
import Link from "next/link";

import { RecentBlock } from "@/components/people/record-overview";
import { RecordChecksCard, type RecordCheckRow } from "@/components/assets/model-record/record-checks";
import { CardDetail, CardHeadline, CardLabel, CardStack, RecordCard } from "@/components/ui/record-cards/card";
import { DetailCard, FactCard, FactGrid, RailFact, type DetailRow } from "@/components/ui/record-cards/facts";
import { useFormatters } from "@/components/providers/format-provider";
import { locationHeadline, locationHealth, type LocationHealthRow, type LocationTabKey } from "@/lib/location-record";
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

interface LocationNow { headline: React.ReactNode; detail: string }

/**
 * Where the place stands: `12 of 40 · 30% full` (or `12 stored here`) and `n in the building · n out`. Absent for an
 * empty place with no capacity (the header's `0 assets` says it). `out` is exact, from the server (never counted
 * from the capped lists, which once read "1 in the building · 50 out").
 */
function locationNow(location: LocationDetail): LocationNow | null {
  const stored = location._count.assets + location._count.bulkAssets + location._count.kits;
  if (stored === 0 && location.capacity == null) return null;
  const out = location.stock.out;
  const headline = location.capacity != null
    ? <><span className="t-mono">{stored}</span> of <span className="t-mono">{location.capacity}</span>{location.fill != null ? <span className="text-muted"> · {location.fill}% full</span> : null}</>
    : <><span className="t-mono">{stored}</span> stored here</>;
  return { headline, detail: `${stored - out} in the building · ${out > 0 ? `${out} out` : "none out"}` };
}

/** `Last movement` and `Place` (only the Maps link: the header prints the address, Identity the parent). */
function useLocationFacts(location: LocationDetail): { label: string; value: React.ReactNode; missing?: boolean }[] {
  const { formatDate } = useFormatters();
  const maps = mapsHref(location);
  return [
    location.lastMovement != null
      ? { label: "Last movement", value: <span className="t-mono">{formatDate(new Date(location.lastMovement))}</span> }
      : { label: "Last movement", value: "No movement on record", missing: true },
    ...(maps ? [{ label: "Place", value: <a className="text-link hover:underline" href={maps} target="_blank" rel="noopener noreferrer">Open in Maps ↗</a> }] : []),
  ];
}

/** Parent, default, tags and notes. The type is in the header; a top-level place has no "Inside" (absent, never "Top level"). */
function identityOf(location: LocationDetail): DetailRow[] {
  return [
    { label: "Inside", value: location.parent ? <Link className="text-link hover:underline" href={`/locations/${location.parent.id}`}>{location.parent.name}</Link> : null },
    { label: "Default", value: location.isDefault ? "New assets start here" : null },
    { label: "Tags", value: location.tags.length ? location.tags.join(", ") : null },
    { label: "Notes", value: location.notes ? <span className="whitespace-pre-wrap">{location.notes}</span> : null },
  ];
}

/**
 * Overview on the record-card kit (record cards, 2026-12-11): the Now card (how full the place is, what is out),
 * the checks card (`Needs attention` / `Nearly tidy` / `All tidy` from `locationHealth`, failing rows linking to
 * their fix, the clear ones folded), Last movement · Place as fact cards, Identity and Recent. No rail: nothing
 * here shows twice.
 */
export function LocationOverview({ location, openTab, onLabels }: { location: LocationDetail; openTab: (t: LocationTabKey) => void; onLabels?: () => void }) {
  const rows = healthOf(location);
  const now = locationNow(location);
  const facts = useLocationFacts(location);
  return (
    <CardStack className="max-w-[1080px]">
      {now ? (
        <RecordCard tone="lead" aria-label="How full this place is">
          <CardLabel>Now</CardLabel>
          <CardHeadline>{now.headline}</CardHeadline>
          <CardDetail>{now.detail}</CardDetail>
        </RecordCard>
      ) : null}
      <RecordChecksCard {...locationHeadline(rows)} rows={locationCheckRows(rows, openTab, onLabels)} />
      <FactGrid columns={facts.length as 1 | 2} label="Facts">
        {facts.map((f) => <FactCard key={f.label} label={f.label} value={f.value} missing={f.missing} />)}
      </FactGrid>
      <DetailCard title="Identity" rows={identityOf(location)} />
      <RecentBlock card entityType="location" entityId={location.id} onHistory={() => openTab("history")} />
    </CardStack>
  );
}

/** The context rail on every tab but Overview: Now, the same facts and Identity, hidden on a phone. */
export function LocationRail({ location }: { location: LocationDetail }) {
  const now = locationNow(location);
  const facts = useLocationFacts(location);
  return (
    <aside aria-label="Location facts" className="hidden w-64 shrink-0 space-y-4 lg:block">
      {now ? <RailFact label="Now"><p>{now.headline}</p><p className="text-muted">{now.detail}</p></RailFact> : null}
      {facts.map((f) => <RailFact key={f.label} label={f.label}><p className={f.missing ? "text-muted" : undefined}>{f.value}</p></RailFact>)}
      {identityOf(location).filter((r) => r.value).map((r) => <RailFact key={r.label} label={r.label}><p>{r.value}</p></RailFact>)}
    </aside>
  );
}
