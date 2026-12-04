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

interface PickerProps {
  item: LineItemData;
  onClose: () => void;
  onConfirm: (item: LineItemData, choice: SaleSourceChoice) => Promise<unknown>;
}

/**
 * `Sell from the rental fleet…` (a new-stock sale, before it is prepped): choose the fleet unit the sale disposes of.
 * A serialised model takes one asset by tag (the add-sale form's own lookup), a bulk model one of its stock rows.
 * Writes nothing itself: `onConfirm` is the tab's one `setSaleSource` closure (ONE write, ONE exact Undo).
 */
export function SaleSourceDialog({ item, onClose, onConfirm }: { item: LineItemData | null } & Omit<PickerProps, "item">) {
  return (
    <Dialog open={item != null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">{item && <Picker key={item.id} item={item} onClose={onClose} onConfirm={onConfirm} />}</DialogContent>
    </Dialog>
  );
}

function Picker(p: PickerProps) {
  const bulk = p.item.model?.assetType === "BULK";
  return (
    <>
      <DialogHeader>
        <DialogTitle>Sell {equipmentRowModel(p.item).title} from the rental fleet</DialogTitle>
        <DialogDescription>
          The sale stops taking stock from the new-stock pool (it goes back) and sells {bulk ? `${p.item.quantity} from a fleet stock row` : "one fleet unit"} instead.
          Only before the line is prepped; Undo puts it all back.
        </DialogDescription>
      </DialogHeader>
      {bulk ? <BulkPicker {...p} /> : <SerialisedPicker {...p} />}
    </>
  );
}

function ChoiceFooter({ choice, item, onClose, onConfirm }: PickerProps & { choice: SaleSourceChoice | null }) {
  const [busy, setBusy] = React.useState(false);
  const submit = async () => {
    if (!choice) return;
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
    <DialogFooter>
      <Button type="button" variant="line" onClick={onClose}>Cancel</Button>
      <Button type="button" disabled={busy || !choice} onClick={() => void submit()}>Sell from the fleet</Button>
    </DialogFooter>
  );
}

function BulkPicker(p: PickerProps) {
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const [picked, setPicked] = React.useState<string | null>(null);
  const rows = useAuthedQuery(api.bulkAssets.listByModel, orgId && p.item.modelId ? { modelId: p.item.modelId, orgId } : "skip");
  const active = rows?.filter((b) => b.isActive !== false);
  const chosen = picked ?? active?.[0]?.id ?? null;
  return (
    <>
      <BulkChoice rows={active} chosen={chosen} onChoose={setPicked} />
      <ChoiceFooter {...p} choice={chosen ? { bulkAssetId: chosen } : null} />
    </>
  );
}

function SerialisedPicker(p: PickerProps) {
  const { data: activeOrg } = useActiveOrganization();
  const [tag, setTag] = React.useState("");
  const [lookupTag, setLookupTag] = React.useState("");
  const { data: lookup, isLoading } = useServerQuery({
    queryKey: ["sale-source-asset-lookup", activeOrg?.id, lookupTag],
    queryFn: () => lookupAssetByTag(lookupTag, undefined, undefined, undefined),
    enabled: lookupTag.length > 0,
  });
  const asset = lookup?.found ? lookup.asset : null;
  const sameModel = !!asset && asset.modelId === p.item.modelId;
  return (
    <>
      <SerialisedChoice
        tag={tag}
        onTag={setTag}
        onLookup={() => setLookupTag(tag.trim())}
        lookupTag={lookupTag}
        loading={isLoading}
        assetTag={asset?.assetTag ?? null}
        wrongModel={!!asset && !sameModel}
      />
      <ChoiceFooter {...p} choice={asset && sameModel ? { assetId: asset.id } : null} />
    </>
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

function LookupNote(p: { loading: boolean; assetTag: string | null; wrongModel: boolean; lookupTag: string }) {
  if (p.loading) {
    return <p className="flex items-center gap-2 text-caption text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" />Looking up…</p>;
  }
  if (p.wrongModel) {
    return <p className="flex items-center gap-2 text-caption text-t-out"><XCircle className="h-3.5 w-3.5" />{p.assetTag} is not the same model as this sale.</p>;
  }
  if (p.assetTag) {
    return <p className="flex items-center gap-2 text-caption text-ok"><CheckCircle2 className="h-3.5 w-3.5" />Selling <span className="t-mono">{p.assetTag}</span></p>;
  }
  return <p className="flex items-center gap-2 text-caption text-t-out"><XCircle className="h-3.5 w-3.5" />No asset found with tag &quot;{p.lookupTag}&quot;.</p>;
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
      {p.lookupTag && <LookupNote loading={p.loading} assetTag={p.assetTag} wrongModel={p.wrongModel} lookupTag={p.lookupTag} />}
    </div>
  );
}
