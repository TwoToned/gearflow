import type { NativeAssetDetail } from "@/lib/asset-detail-reconstruct";
import { conditionLabels, formatLabel } from "@/lib/status-labels";
import { formatDate } from "@/lib/formatters";

/** One line of the Overview's Identity block. A pure derivation, so it is tested without React. */
export interface IdentityRow {
  label: string;
  value: string;
  mono?: boolean;
  /** Where the value links (the test & tag record). */
  href?: string;
}

type Asset = NativeAssetDetail;

function specRows(asset: Asset): IdentityRow[] {
  const specs = (asset.model?.specifications ?? null) as unknown;
  const pairs: [string, string][] = Array.isArray(specs)
    ? (specs as { key: string; value: string }[]).map((s) => [s.key, s.value])
    : Object.entries((specs as Record<string, string> | null) ?? {});
  return pairs.map(([label, value]) => ({ label, value }));
}

/**
 * Serial, barcode, condition, purchase date, then the model's specifications. Unset rows are absent, and so is
 * anything another part of the page already says (DESIGN.md, each fact once): a barcode equal to the tag (the
 * page title), the category (the header) and the test & tag state (its own health row, with View).
 */
export function identityRows(asset: Asset): IdentityRow[] {
  const rows: (IdentityRow | false | null)[] = [
    !!asset.serialNumber && { label: "Serial", value: asset.serialNumber, mono: true },
    !!asset.barcode && asset.barcode !== asset.assetTag && { label: "Barcode", value: asset.barcode, mono: true },
    { label: "Condition", value: conditionLabels[asset.condition] ?? formatLabel(asset.condition) },
    asset.purchaseDate ? { label: "Purchased", value: formatDate(asset.purchaseDate) } : null,
  ];
  return [...rows.filter((r): r is IdentityRow => !!r), ...specRows(asset)];
}
