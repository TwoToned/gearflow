"use client";

import Link from "next/link";

import type { NativeAssetDetail } from "@/lib/asset-detail-reconstruct";
import type { AssetHealth, HealthCheck, HealthFix } from "../../../../convex/lib/assetHealth";
import type { AssetTabKey } from "@/lib/asset-tabs";
import { CanDo } from "@/components/auth/permission-gate";
import { CustomFieldsDisplay } from "@/components/custom-fields/custom-fields-display";
import { AssetAccessoriesManager } from "@/components/assets/asset-accessories-manager";
import { CardDetail, CardHeadline, CardLabel, CardStack, CardTextButton, CardTextLink, CardTitle, CardWithVerbs, RecordCard } from "@/components/ui/record-cards/card";
import { ChecksCard, type CheckRowData } from "@/components/ui/record-cards/checks";
import { FactCard, FactGrid } from "@/components/ui/record-cards/facts";
import { identityRows, type IdentityRow } from "@/lib/asset-identity";
import { cn, focusRing } from "@/lib/utils";
import { lastScanFact, nowTone, ParentLine, useAssetNow, useOwnerFact, useValueFact, type AssetFact } from "./asset-facts";

type Asset = NativeAssetDetail;

/** Where a health row's or a missing fact's link goes: the surface that owns the fix. The page supplies the verbs. */
export interface HealthActions {
  openTab: (tab: AssetTabKey) => void;
  registerTestTag?: () => void;
  viewTestTag?: () => void;
  scheduleService?: () => void;
  reportIssue?: () => void;
  /** Opens the edit sheet (a missing value's fix); absent for a caller who can't edit. */
  edit?: () => void;
  /** Opens the scanner (a missing last scan's fix). */
  scan?: () => void;
}

/** The checks card's title tone: the verdict from `assetHealth()`, red when it can't go out, green when ready. */
const VERDICT_TONE = { "Ready to go": "text-ok", "Nearly ready": "text-ink", "Can't go out": "text-t-out" } as const;

function fixHandler(fix: HealthFix | undefined, a: HealthActions): (() => void) | undefined {
  if (!fix) return undefined;
  switch (fix.kind) {
    case "tab": return () => a.openTab(fix.tab);
    case "register-test-tag": return a.registerTestTag;
    case "view-test-tag": return a.viewTestTag;
    case "schedule-service": return a.scheduleService;
    case "report-issue": return a.reportIssue;
  }
}

/**
 * `assetHealth()`'s rows onto the kit's checks card, WITHOUT the whereabouts row: the Now card above already says
 * where the unit is and how late it is (each fact once). The verdict stays `assetHealth()`'s own. An action the
 * caller cannot do is left off (the row still reads).
 */
function healthRows(checks: HealthCheck[], a: HealthActions): CheckRowData[] {
  return checks
    .filter((c) => c.id !== "whereabouts")
    .map((c) => ({ id: c.id, severity: c.severity, title: c.title, detail: c.detail, actionLabel: c.actionLabel, onAction: fixHandler(c.fix, a) }));
}

function HealthCard({ health, actions }: { health: AssetHealth; actions: HealthActions }) {
  const rows = healthRows(health.checks, actions);
  const clear = rows.filter((r) => r.severity === "pass").length;
  const failing = rows.length - clear;
  return (
    <ChecksCard
      label="Health"
      title={<span className={VERDICT_TONE[health.headline]}>{health.headline}</span>}
      // The count word only while something is left to sort; `all clear` would contradict `Nearly ready` when the
      // only thing left is where the unit is (which the Now card says).
      word={failing > 0 ? { text: `${failing} to sort`, tone: rows.some((r) => r.severity === "blocking") ? "text-t-out" : "text-warn" } : null}
      summary={`${clear} of ${rows.length} checks clear`}
      rows={rows}
    />
  );
}

/** The Now card: where the unit is in one sentence, the facts it rests on, and the one quiet way to the thing it names. */
function NowCard({ asset, actions }: { asset: Asset; actions: HealthActions }) {
  const now = useAssetNow(asset);
  const verb = now.job ? (
    <CardTextLink href={`/projects/${now.job.projectId}`}>Open the job ›</CardTextLink>
  ) : asset.status === "IN_MAINTENANCE" ? (
    <CardTextButton onClick={() => actions.openTab("maintenance")}>Maintenance ›</CardTextButton>
  ) : null;
  return (
    <RecordCard tone="lead" aria-label="Where this asset is">
      <CardWithVerbs verbs={verb}>
        <CardLabel>Now</CardLabel>
        <CardHeadline tone={nowTone(now)}>
          {now.headline}
          {now.late ? <span className="text-warn"> · {now.late}</span> : null}
        </CardHeadline>
        {now.detail.length ? <CardDetail>{now.detail.join(" · ")}</CardDetail> : null}
        <ParentLine parent={asset.parentAsset} />
      </CardWithVerbs>
    </RecordCard>
  );
}

/** A fact as a kit fact card; a missing one carries its fix as the link (desktop) and the phone row's value. */
function Fact({ fact, fix }: { fact: AssetFact; fix?: { label: string; run: () => void } }) {
  const link = fact.missing && fix ? <CardTextButton onClick={fix.run}>{fix.label}</CardTextButton> : null;
  return <FactCard label={fact.label} value={fact.value} missing={fact.missing} sub={fact.sub} link={link} phoneValue={link ?? undefined} />;
}

function Facts({ asset, orgId, actions }: { asset: Asset; orgId?: string; actions: HealthActions }) {
  const value = useValueFact(asset);
  const owner = useOwnerFact(asset, orgId);
  return (
    <FactGrid columns={3} label="Facts">
      <Fact fact={lastScanFact(asset)} fix={actions.scan ? { label: "Scan it", run: actions.scan } : undefined} />
      <Fact fact={value} fix={actions.edit ? { label: "Add value", run: actions.edit } : undefined} />
      <Fact fact={owner} />
    </FactGrid>
  );
}

function IdentityValue({ row }: { row: IdentityRow }) {
  if (row.href) return <Link href={row.href} className={cn("hover:underline", focusRing)}>{row.value}</Link>;
  return <span className={row.mono ? "t-mono" : undefined}>{row.value}</span>;
}

/** Serial, barcode, condition, purchase date and the model's specifications, as one small label / value card. */
function IdentityCard({ asset }: { asset: Asset }) {
  return (
    <RecordCard aria-label="Identity" className="space-y-2">
      <CardTitle>Identity</CardTitle>
      <dl className="grid gap-x-8 sm:grid-cols-2">
        {identityRows(asset).map((row, i) => (
          <div key={`${row.label}-${i}`} className="flex justify-between gap-3 border-t border-line py-1.5 text-table-cell">
            <dt className="text-muted">{row.label}</dt>
            <dd className="min-w-0 text-right text-ink"><IdentityValue row={row} /></dd>
          </div>
        ))}
      </dl>
      <CustomFieldsDisplay entityType="ASSET" values={asset.customFieldValues as Record<string, string> | null | undefined} />
    </RecordCard>
  );
}

function ReadOnlyAccessories({ asset }: { asset: Asset }) {
  const own = new Set(asset.childBulkItems.map((c) => c.bulkAssetId));
  const inherited = (asset.model?.bulkAccessories ?? []).filter((m) => !own.has(m.bulkAssetId));
  const total = asset.childAssets.length + asset.childBulkItems.length + inherited.length;
  if (total === 0) return <p className="text-table-cell text-muted">No accessories yet.</p>;
  return (
    <ul className="space-y-1 text-table-cell">
      {asset.childAssets.map((c) => <li key={c.id}><span className="font-medium">{c.assetTag}</span> <span className="text-muted">{c.model?.name ?? ""}</span></li>)}
      {asset.childBulkItems.map((c) => <li key={c.id} className="font-medium">{c.quantity}× {c.bulkAsset?.model?.name ?? c.bulkAsset?.assetTag}</li>)}
      {inherited.map((c) => <li key={c.id}><span className="font-medium">{c.quantity}× {c.bulkAsset?.model?.name ?? c.bulkAsset?.assetTag}</span> <span className="text-badge text-muted">from model</span></li>)}
    </ul>
  );
}

function AccessoriesCard({ asset }: { asset: Asset }) {
  return (
    <RecordCard aria-label="Accessories" className="space-y-2">
      <CardTitle>Accessories</CardTitle>
      <CanDo resource="asset" action="update" fallback={<ReadOnlyAccessories asset={asset} />}>
        <AssetAccessoriesManager
          assetId={asset.id}
          childAssets={asset.childAssets}
          childBulkItems={asset.childBulkItems}
          inheritedBulkItems={asset.model?.bulkAccessories ?? []}
          onChanged={() => undefined}
        />
      </CanDo>
    </RecordCard>
  );
}

/**
 * Overview on the record-card kit (record cards, 2026-12-11; the owner's pilot): the Now card (where the unit is, in
 * one sentence, with the job it names), the health checks card (`assetHealth()`'s verdict and rows, failing rows
 * linking to their fix, clear ones folded), then Last scan · Value · Owner as fact cards, Identity and Accessories.
 * Nothing here is stored: health is derived (`assetHealth`), the facts are the shared `asset-facts` derivations.
 * The header's meta (model, category, place) is not repeated.
 */
export function AssetOverview({ asset, health, actions, orgId }: { asset: Asset; health: AssetHealth; actions: HealthActions; orgId?: string }) {
  return (
    <CardStack className="max-w-[1080px]">
      <NowCard asset={asset} actions={actions} />
      <HealthCard health={health} actions={actions} />
      <Facts asset={asset} orgId={orgId} actions={actions} />
      <IdentityCard asset={asset} />
      {!asset.parentAsset ? <AccessoriesCard asset={asset} /> : null}
    </CardStack>
  );
}
