"use client";

import * as React from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useServerQuery } from "@/hooks/use-server-query";
import { useActiveOrganization } from "@/lib/auth-client";
import { equipmentRowModel } from "@/lib/equipment-row-model";
import { lookupAssetByTag } from "@/server/line-items";
import { api } from "../../../convex/_generated/api";
import type { LineItemData } from "./equipment-row-types";

export type SaleSourceChoice = { assetId?: string; bulkAssetId?: string };

/**
 * `Sell from the rental fleet…` (a new-stock sale, before it is prepped): choose the fleet unit the sale disposes of.
 * A serialised model takes one asset by tag (the add-sale form's own lookup), a bulk model one of its stock rows.
 * Writes nothing itself: `onConfirm` is the tab's one `setSaleSource` closure (ONE write, ONE exact Undo).
 */
export function SaleSourceDialog({
  item,
  onClose,
  onConfirm,
}: {
  item: LineItemData | null;
  onClose: () => void;
  onConfirm: (item: LineItemData, choice: SaleSourceChoice) => Promise<unknown>;
}) {
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const title = item ? equipmentRowModel(item).title : "";
  const bulkModel = item?.model?.assetType === "BULK";
  const [tag, setTag] = React.useState("");
  const [lookupTag, setLookupTag] = React.useState("");
  const [bulkId, setBulkId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    setTag("");
    setLookupTag("");
    setBulkId(null);
  }, [item?.id]);

  const bulkRows = useAuthedQuery(api.bulkAssets.listByModel, item && orgId && bulkModel && item.modelId ? { modelId: item.modelId, orgId } : "skip");
  const activeBulk = (bulkRows ?? []).filter((b) => b.isActive !== false);
  const chosenBulk = bulkId ?? activeBulk[0]?.id ?? null;
  const { data: lookup, isLoading } = useServerQuery({
    queryKey: ["sale-source-asset-lookup", orgId, lookupTag],
    queryFn: () => lookupAssetByTag(lookupTag, undefined, undefined, undefined),
    enabled: !!item && !bulkModel && lookupTag.length > 0,
  });
  const asset = lookup?.found ? lookup.asset : null;
  const sameModel = !!asset && asset.modelId === item?.modelId;
  const choice: SaleSourceChoice | null = bulkModel
    ? chosenBulk ? { bulkAssetId: chosenBulk } : null
    : asset && sameModel ? { assetId: asset.id } : null;

  const submit = async () => {
    if (!item || !choice) return;
    setBusy(true);
    try {
      await onConfirm(item, choice);
      onClose();
    } catch {
      // The write already toasted the reason; the dialog stays open so the choice is not lost.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={item != null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Sell {title} from the rental fleet</DialogTitle>
          <DialogDescription>
            The sale stops taking stock from the new-stock pool (it goes back) and sells {bulkModel ? `${item?.quantity ?? 0} from a fleet stock row` : "one fleet unit"} instead.
            Only before the line is prepped; Undo puts it all back.
          </DialogDescription>
        </DialogHeader>
        {bulkModel ? (
          <BulkChoice rows={bulkRows === undefined ? undefined : activeBulk} chosen={chosenBulk} onChoose={setBulkId} />
        ) : (
          <SerialisedChoice
            tag={tag}
            onTag={setTag}
            onLookup={() => setLookupTag(tag.trim())}
            lookupTag={lookupTag}
            loading={isLoading}
            assetTag={asset?.assetTag ?? null}
            wrongModel={!!asset && !sameModel}
          />
        )}
        <DialogFooter>
          <Button type="button" variant="line" onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={busy || !choice} onClick={() => void submit()}>Sell from the fleet</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BulkChoice({
  rows,
  chosen,
  onChoose,
}: {
  rows: { id: string; assetTag: string; availableQuantity?: number | null; totalQuantity?: number | null }[] | undefined;
  chosen: string | null;
  onChoose: (id: string) => void;
}) {
  if (rows === undefined) {
    return <p className="flex items-center gap-2 text-caption text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" />Checking bulk stock…</p>;
  }
  if (rows.length === 0) return <p className="text-caption text-t-out">No bulk stock row found for this model.</p>;
  return (
    <div role="radiogroup" aria-label="Fleet stock row" className="space-y-1">
      {rows.map((b) => (
        <label key={b.id} className="flex items-center gap-2 rounded-[var(--r)] border border-line px-3 py-2 text-ui-text">
          <input type="radio" name="sale-bulk" checked={chosen === b.id} onChange={() => onChoose(b.id)} />
          <span className="t-mono">{b.assetTag}</span>
          <span className="text-muted">{b.availableQuantity ?? 0} available of {b.totalQuantity ?? 0}</span>
        </label>
      ))}
    </div>
  );
}

function SerialisedChoice(p: {
  tag: string;
  onTag: (v: string) => void;
  onLookup: () => void;
  lookupTag: string;
  loading: boolean;
  assetTag: string | null;
  wrongModel: boolean;
}) {
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          value={p.tag}
          onChange={(e) => p.onTag(e.target.value)}
          placeholder="Asset tag, e.g. AV-AUD-001"
          aria-label="Asset tag"
          className="font-mono"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              p.onLookup();
            }
          }}
        />
        <Button type="button" variant="line" onClick={p.onLookup}>Find</Button>
      </div>
      {p.lookupTag &&
        (p.loading ? (
          <p className="flex items-center gap-2 text-caption text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" />Looking up…</p>
        ) : p.wrongModel ? (
          <p className="flex items-center gap-2 text-caption text-t-out"><XCircle className="h-3.5 w-3.5" />{p.assetTag} is not the same model as this sale.</p>
        ) : p.assetTag ? (
          <p className="flex items-center gap-2 text-caption text-ok"><CheckCircle2 className="h-3.5 w-3.5" />Selling <span className="t-mono">{p.assetTag}</span></p>
        ) : (
          <p className="flex items-center gap-2 text-caption text-t-out"><XCircle className="h-3.5 w-3.5" />No asset found with tag &quot;{p.lookupTag}&quot;.</p>
        ))}
    </div>
  );
}
