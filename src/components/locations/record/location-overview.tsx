"use client";

import { useState } from "react";
import Link from "next/link";

import { ActivityTimeline } from "@/components/activity/activity-timeline";
import { Block, Overline, linkBtn } from "@/components/assets/model-record/model-facts";
import { useFormatters } from "@/components/providers/format-provider";
import { Button } from "@/components/ui/button";
import { locationHeadline, locationHealth, type LocationHealthRow, type LocationTabKey } from "@/lib/location-record";
import { locationTypeLabels } from "@/lib/status-labels";
import { cn } from "@/lib/utils";
import type { LocationDetail } from "./use-location-record";

const mapsHref = (l: LocationDetail) =>
  l.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(l.address)}` : l.latitude != null && l.longitude != null ? `https://www.google.com/maps/search/?api=1&query=${l.latitude},${l.longitude}` : null;

/** The health input from the detail read (the kit state printed is the server's derived key). */
function healthOf(l: LocationDetail): LocationHealthRow[] {
  return locationHealth({
    address: l.address ?? l.parent?.address ?? null,
    isBin: l.parent != null,
    labelState: l.labelState,
    fill: l.fill,
    children: l.children,
    kits: l.kits,
  });
}

function Checks({ rows, openTab, onLabels }: { rows: LocationHealthRow[]; openTab: (t: LocationTabKey) => void; onLabels?: () => void }) {
  const [all, setAll] = useState(false);
  const todo = rows.filter((r) => r.tone !== "pass");
  const clear = rows.filter((r) => r.tone === "pass");
  const shown = all ? todo : todo.slice(0, 4);
  return (
    <>
      {shown.length > 0 ? (
        <ul className="mt-3 divide-y divide-line border-y border-line">
          {shown.map((r) => (
            <li key={r.key} className="flex min-h-11 items-center gap-3 py-1.5">
              <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", r.tone === "error" ? "bg-t-out" : r.tone === "unknown" ? "bg-muted" : "bg-warn")} />
              <span className="min-w-0 flex-1 text-table-cell text-ink">{r.title}{r.detail ? <span className="text-muted"> · {r.detail}</span> : null}</span>
              {r.fix && (r.fix.tab || (r.fix.verb === "labels" && onLabels)) ? (
                <Button variant="ghost" size="sm" className="text-muted" onClick={() => (r.fix?.tab ? openTab(r.fix.tab) : onLabels?.())}>{r.fix.label} ›</Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {todo.length > 4 ? <button type="button" className={cn(linkBtn, "mt-2 text-muted")} onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `and ${todo.length - 4} more`} ›</button> : null}
      {clear.length > 0 ? <p className="mt-2 text-caption text-muted">{clear.length} {todo.length ? "checks clear" : "checks"} · {clear.map((c) => c.title).join(" · ")}</p> : null}
    </>
  );
}

/** `Now`, `Last movement`, `Place`: the same three facts the rail prints on every other tab. */
function LocationFacts({ location, className }: { location: LocationDetail; className?: string }) {
  const { formatDate } = useFormatters();
  const stored = location._count.assets + location._count.bulkAssets + location._count.kits;
  // Exact, from the server (never counted from the capped lists, which once read "1 in the building · 50 out").
  const out = location.stock.out;
  const maps = mapsHref(location);
  return (
    <div className={cn("grid gap-6 sm:grid-cols-3", className)}>
      <Block title="Now">
        <p><b className="t-mono">{stored}</b> {location.capacity != null ? <><span className="text-muted">of</span> <b className="t-mono">{location.capacity}</b>{location.fill != null ? <span className="text-muted"> · {location.fill}% full</span> : null}</> : <span className="text-muted">stored here</span>}</p>
        <p className="text-muted">{stored - out} in the building · {out > 0 ? `${out} out` : "none out"}</p>
      </Block>
      <Block title="Last movement">
        {location.lastMovement != null ? <p className="t-mono">{formatDate(new Date(location.lastMovement))}</p> : <p className="text-muted">No movement on record</p>}
      </Block>
      <Block title="Place">
        {location.address ? <><p>{location.address}</p>{maps ? <a className={linkBtn} href={maps} target="_blank" rel="noopener noreferrer">Open in Maps ↗</a> : null}</> : location.parent ? <p>Inside <Link className="text-link hover:underline" href={`/locations/${location.parent.id}`}>{location.parent.name}</Link></p> : <p className="text-muted">No address set</p>}
      </Block>
    </div>
  );
}

function Identity({ location }: { location: LocationDetail }) {
  const rows: [string, React.ReactNode][] = [
    ["Type", locationTypeLabels[location.type] ?? location.type],
    ["Inside", location.parent ? <Link key="p" className="text-link hover:underline" href={`/locations/${location.parent.id}`}>{location.parent.name}</Link> : "Top level"],
    ...(location.isDefault ? ([["Default", "New assets start here"]] as [string, React.ReactNode][]) : []),
    ...(location.tags.length ? ([["Tags", <span key="t" className="text-muted">{location.tags.join(", ")}</span>]] as [string, React.ReactNode][]) : []),
    ...(location.notes ? ([["Notes", <span key="n" className="whitespace-pre-wrap">{location.notes}</span>]] as [string, React.ReactNode][]) : []),
  ];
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
        <Checks rows={rows} openTab={openTab} onLabels={onLabels} />
      </section>
      <LocationFacts location={location} />
      <Identity location={location} />
      <Block title="Recent"><ActivityTimeline entityType="location" entityId={location.id} limit={4} /></Block>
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
