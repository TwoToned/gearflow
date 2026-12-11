"use client";

import Link from "next/link";

import type { NativeAssetDetail } from "@/lib/asset-detail-reconstruct";
import { whereaboutsOf } from "@/lib/asset-whereabouts";
import { assetNowWords, type AssetNow } from "@/lib/asset-now";
import { assetStatusLabels, formatLabel } from "@/lib/status-labels";
import { formatCurrency, formatDate } from "@/lib/formatters";
import { cn, focusRing } from "@/lib/utils";
import { useMemberRoster } from "@/hooks/use-member-roster";
import { ownerText } from "@/lib/asset-owner";
import { warrantyText } from "@/lib/asset-warranty";
import { useStableNow } from "@/hooks/use-stable-now";
import { daysOverdueBack } from "../../../../convex/lib/assetHealth";

/**
 * The asset page's facts, each derived ONCE (spec §9d.2, record cards 2026-12-11): where it is now (`useAssetNow`,
 * the Overview's Now card and the rail's Now), the last scan, the value and the owner. Overview renders them as the
 * record-card kit's Now card and fact cards; the context rail on every other tab prints the SAME data stacked, so a
 * fact never shows twice on one screen and the two can never drift. Owner is `ownerUserId` (a member) or `ownerName`
 * (free text); neither = `Owned`.
 */
type Asset = NativeAssetDetail;

const statusLabel = (s: string) => assetStatusLabels[s] ?? formatLabel(s);

/** Where it is now, as the Now card's words (`assetNowWords` over `whereaboutsOf` and the health rule's lateness). */
export function useAssetNow(asset: Asset): AssetNow {
  const now = useStableNow();
  const dueBack = asset.facts.dueBackAt;
  // Only a unit still out can be late; the checklist's `Out, n days overdue` reads the same rule.
  const lateDays = asset.status === "CHECKED_OUT" ? daysOverdueBack(dueBack, now) : 0;
  return assetNowWords(whereaboutsOf(asset), { lateDays, dueBack: dueBack ? formatDate(new Date(dueBack)) : null, statusLabel });
}

/** One fact as data: the value, whether it is a "not yet" sentence, and its one muted line. */
export interface AssetFact {
  label: string;
  value: string;
  missing?: boolean;
  sub?: string | null;
}

/** The last time this unit was seen: a scan or a check, from records that already exist (no scan write of its own). */
export function lastScanFact(asset: Asset): AssetFact {
  const last = asset.facts.lastScan;
  const at = last?.at ?? asset.facts.lastScanAt;
  const sub = last ? [last.by, last.where, last.what].filter(Boolean).join(" · ") : null;
  return at ? { label: "Last scan", value: formatDate(new Date(at)), sub: sub || null } : { label: "Last scan", value: "No scan yet", missing: true };
}

function valueRows(asset: Asset, now: number): string[] {
  const rows: string[] = [];
  if (asset.model?.replacementCost != null) rows.push(`${formatCurrency(asset.model.replacementCost)} to replace`);
  if (asset.purchasePrice != null) rows.push(`Cost ${formatCurrency(asset.purchasePrice)}`);
  const supplier = asset.supplier?.name || asset.purchaseSupplier;
  if (supplier) rows.push(`From ${supplier}`);
  if (asset.warrantyExpiry) rows.push(`Warranty ${warrantyText(asset.warrantyExpiry, now)}`);
  return rows;
}

/**
 * What it is worth and cost: the first figure is the value, the rest its line. Cost is ABSENT (null) for a caller who
 * may not see it, and is then not printed; with nothing recorded the fact is a muted `No value yet`.
 */
export function useValueFact(asset: Asset): AssetFact {
  const now = useStableNow();
  const [first, ...rest] = valueRows(asset, now);
  if (!first) return { label: "Value", value: "No value yet", missing: true };
  return { label: "Value", value: first, sub: rest.join(" · ") || null };
}

export function useOwnerFact(asset: Asset, orgId: string | undefined): AssetFact {
  const { nameOf } = useMemberRoster(orgId);
  return { label: "Owner", value: ownerText(asset, nameOf) };
}

const link = cn("font-semibold text-ink hover:text-link hover:underline rounded-sm", focusRing);

/** `Accessory of TTP0003 Rack A`, linked to the parent unit; absent for a unit that isn't one. */
export function ParentLine({ parent }: { parent: Asset["parentAsset"] }) {
  if (!parent) return null;
  return (
    <p className="text-ui-text">
      <Link href={`/assets/registry/${parent.id}`} className={link}>Accessory of {parent.assetTag}</Link>
      {parent.customName ? <span className="text-muted"> {parent.customName}</span> : null}
    </p>
  );
}

const TONE: Record<AssetNow["tone"], string> = { ink: "text-ink", out: "text-t-out", muted: "text-ink-2" };

/** The Now words' tone class (the Now card's headline and the rail's first line). */
export const nowTone = (n: AssetNow) => TONE[n.tone];

function RailFact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-caption text-muted">{label}</p>
      <div className="mt-0.5 space-y-0.5 text-table-cell text-ink">{children}</div>
    </div>
  );
}

function RailData({ fact }: { fact: AssetFact }) {
  return (
    <RailFact label={fact.label}>
      <p className={fact.missing ? "text-muted" : undefined}>{fact.value}</p>
      {fact.sub ? <p className="text-muted">{fact.sub}</p> : null}
    </RailFact>
  );
}

/** Used by the rail: the same facts, `Now · Last scan · Value · Owner`, stacked. Not shown on Overview or on a phone. */
export function AssetRail({ asset, orgId }: { asset: Asset; orgId?: string }) {
  const now = useAssetNow(asset);
  const value = useValueFact(asset);
  const owner = useOwnerFact(asset, orgId);
  return (
    <aside aria-label="Asset facts" className="hidden w-60 shrink-0 space-y-4 lg:block">
      <RailFact label="Now">
        <p className={nowTone(now)}>
          {now.job ? <Link href={`/projects/${now.job.projectId}`} className={link}>{now.headline}</Link> : now.headline}
        </p>
        {now.detail.length || now.late ? (
          <p className="text-muted">
            {now.detail.join(" · ")}
            {now.late ? <span className="font-semibold text-warn">{now.detail.length ? " · " : ""}{now.late}</span> : null}
          </p>
        ) : null}
        <ParentLine parent={asset.parentAsset} />
      </RailFact>
      <RailData fact={lastScanFact(asset)} />
      <RailData fact={value} />
      <RailData fact={owner} />
    </aside>
  );
}
