"use client";
// use-client: dialog state + one-shot available-gear reads (R-8.1.1)

import { useCallback, useMemo, useRef, useState } from "react";
import { useConvex, useConvexAuth } from "convex/react";
import { ScanBarcode, X } from "lucide-react";
import { toast } from "sonner";

import { api } from "../../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { ComboboxPicker } from "@/components/ui/combobox-picker";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useKitWrites } from "@/hooks/use-kit-writes";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { useServerQuery } from "@/hooks/use-server-query";
import { cn, disabledState, focusRing } from "@/lib/utils";

/** `Add items…`: scan or search available serialised assets, stage them, add them in one write. */
export function AddItemsDialog({ kitId, orgId, open, onOpenChange }: { kitId: string; orgId: string | undefined; open: boolean; onOpenChange: (o: boolean) => void }) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const writes = useKitWrites();
  const [staged, setStaged] = useState<Array<{ assetId: string; assetTag: string; modelName: string }>>([]);
  const { data: available = [], refetch } = useServerQuery({
    queryKey: ["kit-available-assets", orgId, isAuthenticated, open],
    queryFn: () => convex.query(api.kits.availableAssets, { orgId: orgId! }),
    enabled: !!orgId && isAuthenticated && open,
  });
  const close = () => { onOpenChange(false); setStaged([]); };
  const add = useServerMutation({
    mutationFn: () => writes.addSerializedItems(kitId, staged.map((s) => ({ assetId: s.assetId }))),
    onSuccess: () => { toast.success(`${staged.length} item${staged.length > 1 ? "s" : ""} added to kit`); void refetch(); close(); },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Add items to kit</DialogTitle></DialogHeader>
        <p className="text-ui-text text-muted">Scan a barcode or search for an asset to add it to the list. Repeat for multiple items.</p>
        <ScanInput
          availableAssets={available}
          stagedIds={new Set(staged.map((i) => i.assetId))}
          onAdd={(a) => setStaged((prev) => [...prev, { assetId: a.id, assetTag: a.assetTag, modelName: a.model?.name || "—" }])}
        />
        {staged.length > 0 ? (
          <div className="max-h-48 space-y-1 overflow-y-auto">
            {staged.map((item, i) => (
              <div key={item.assetId} className="flex items-center gap-2 rounded-[var(--r)] border border-line px-3 py-1.5 text-ui-text">
                <div className="min-w-0 flex-1"><span className="t-mono font-medium text-ink">{item.assetTag}</span><span className="ml-2 break-words text-muted">{item.modelName}</span></div>
                <button type="button" onClick={() => setStaged((prev) => prev.filter((_, j) => j !== i))} className={cn("shrink-0 rounded-sm text-muted hover:text-t-out", focusRing)} aria-label={`Remove ${item.assetTag}`}><X className="h-4 w-4" /></button>
              </div>
            ))}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="line" onClick={close}>Cancel</Button>
          <Button onClick={() => add.mutate()} disabled={staged.length === 0} loading={add.isPending}>Add {staged.length} item{staged.length !== 1 ? "s" : ""}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** `Add bulk item…`: pick bulk stock, a quantity and an optional position. */
export function AddBulkItemDialog({ kitId, orgId, open, onOpenChange }: { kitId: string; orgId: string | undefined; open: boolean; onOpenChange: (o: boolean) => void }) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const writes = useKitWrites();
  const [assetId, setAssetId] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [position, setPosition] = useState("");
  const { data: available = [], refetch } = useServerQuery({
    queryKey: ["kit-available-bulk", orgId, isAuthenticated, open],
    queryFn: () => convex.query(api.kits.availableBulkAssets, { orgId: orgId! }),
    enabled: !!orgId && isAuthenticated && open,
  });
  const add = useServerMutation({
    mutationFn: () => writes.addBulkItem(kitId, { bulkAssetId: assetId, quantity, position: position || undefined }),
    onSuccess: () => { toast.success("Bulk item added to kit"); void refetch(); onOpenChange(false); setAssetId(""); setQuantity(1); setPosition(""); },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Add bulk item</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-2">
            <Label>Bulk asset</Label>
            <ComboboxPicker
              value={assetId}
              onChange={setAssetId}
              options={available.map((a) => ({ value: a.id, label: a.assetTag, description: `${a.model?.name || "—"} (${a.availableQuantity} available)` }))}
              placeholder="Select a bulk asset..."
              searchPlaceholder="Search available bulk assets..."
            />
          </div>
          <div className="space-y-2"><Label htmlFor="add-bulk-quantity">Quantity</Label><Input id="add-bulk-quantity" type="number" min={1} value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} /></div>
          <div className="space-y-2"><Label htmlFor="add-bulk-position">Position (optional)</Label><Input id="add-bulk-position" value={position} onChange={(e) => setPosition(e.target.value)} placeholder="e.g. Bottom compartment" /></div>
        </div>
        <DialogFooter><Button onClick={() => add.mutate()} disabled={!assetId || quantity < 1} loading={add.isPending}>Add bulk item</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Scan / Search Input for adding items ────────────────────────────────────

interface AvailableAsset {
  id: string;
  assetTag: string;
  model: { name: string } | null;
}

function ScanInput({
  availableAssets,
  stagedIds,
  onAdd,
}: {
  availableAssets: AvailableAsset[];
  stagedIds: Set<string>;
  onAdd: (asset: AvailableAsset) => void;
}) {
  const [search, setSearch] = useState("");
  const [showResults, setShowResults] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Filter out already-staged assets
  const filtered = useMemo(() => {
    const remaining = availableAssets.filter((a) => !stagedIds.has(a.id));
    if (!search) return remaining.slice(0, 20);
    const lower = search.toLowerCase();
    return remaining.filter(
      (a) =>
        a.assetTag.toLowerCase().includes(lower) ||
        (a.model?.name.toLowerCase().includes(lower) ?? false),
    );
  }, [availableAssets, stagedIds, search]);

  const handleSelect = useCallback(
    (asset: AvailableAsset) => {
      onAdd(asset);
      setSearch("");
      setShowResults(false);
      // Refocus input for next scan
      setTimeout(() => inputRef.current?.focus(), 0);
    },
    [onAdd],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && search) {
        e.preventDefault();
        // Try exact match on asset tag first, then first filtered result
        const exact = filtered.find(
          (a) => a.assetTag.toLowerCase() === search.toLowerCase(),
        );
        const match = exact || filtered[0];
        if (match) {
          handleSelect(match);
        } else {
          toast.error("No matching asset found");
        }
      }
    },
    [search, filtered, handleSelect],
  );

  return (
    <div className="space-y-2">
      <div className="relative">
        <div className="relative">
          <ScanBarcode className="absolute left-2.5 top-2.5 h-4 w-4 text-muted" />
          <Input
            ref={inputRef}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setShowResults(true);
            }}
            onFocus={() => setShowResults(true)}
            onBlur={() => {
              // Delay to allow click on result
              setTimeout(() => setShowResults(false), 200);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Scan barcode or search by tag / model..."
            className="pl-9"
            autoFocus
          />
        </div>
        {showResults && search && (
          <div className="absolute z-50 mt-1 w-full rounded-[var(--r)] border border-line bg-elev shadow-[var(--sh-card)] max-h-48 overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-ui-text text-muted">
                No matching available assets.
              </div>
            ) : (
              filtered.map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleSelect(asset)}
                  className={cn("flex w-full items-center gap-2 px-3 py-2 text-ui-text hover:bg-paper-2 text-left rounded-sm", focusRing, disabledState)}
                >
                  <span className="t-mono font-medium text-ink">{asset.assetTag}</span>
                  <span className="text-muted">{asset.model?.name || "—"}</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
