"use client";

import { useState } from "react";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { useServerQuery } from "@/hooks/use-server-query";
import { toast } from "sonner";
import { Plus, X, Cable, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { ComboboxPicker } from "@/components/ui/combobox-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useModelAccessoryWrites } from "@/hooks/use-model-accessories-writes";
import { useKitAccessoryWrites } from "@/hooks/use-kit-accessory-writes";
import { useConvex, useConvexAuth } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { useActiveOrganization } from "@/lib/auth-client";

type Inclusion = "DEFAULT" | "OPTIONAL";

/** A model's or a kit's accessories share one manager; kit rows may also be free text (never a model's). */
export type AccessoryOwner = { kind: "model" | "kit"; id: string };

/** One accessory row as the manager shows it (`label` is already resolved by the owner's page). */
export type AccessoryRow = {
  id: string;
  quantity: number;
  inclusion?: Inclusion;
  label: string;
};

interface Props {
  owner: AccessoryOwner;
  accessories: AccessoryRow[];
  /** Edit controls are ABSENT (not disabled) without the owner's update permission. Default true. */
  canEdit?: boolean;
  /** Called after an add/remove/update so the parent detail page can refetch (the model page; a kit subscribes live). */
  onChanged?: () => void;
  /** The list's own label. A model page already heads the whole block `Accessories`, so it says `From stock` here. */
  heading?: string;
}

type AddValues = { bulkAssetId?: string; name?: string; quantity: number; inclusion: Inclusion };

const INCLUSION_LABEL: Record<Inclusion, string> = {
  DEFAULT: "default",
  OPTIONAL: "optional",
};

/** Edit-accessory dialog — split out of ModelAccessoriesManager so the parent's
 *  own branch count stays under the complexity ratchet (R-3.6); this component
 *  owns its own qty/inclusion draft state, reset via `key={accessory.id}` by
 *  the caller (see below). */
function EditAccessoryDialog({
  accessory,
  onClose,
  onSave,
  saving,
}: {
  accessory: AccessoryRow;
  onClose: () => void;
  onSave: (values: { quantity: number; inclusion: Inclusion }) => void;
  saving: boolean;
}) {
  const [editQty, setEditQty] = useState(accessory.quantity);
  const [editInclusion, setEditInclusion] = useState<Inclusion>(accessory.inclusion ?? "DEFAULT");

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit {accessory.label}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-2">
            <Label htmlFor="acc-edit-qty">Quantity per asset</Label>
            <Input
              id="acc-edit-qty"
              type="number"
              min={1}
              value={editQty}
              onChange={(e) => setEditQty(Number(e.target.value))}
            />
          </div>
          <div className="space-y-2">
            <Label>Inclusion</Label>
            <Select value={editInclusion} onValueChange={(v) => setEditInclusion(v as Inclusion)}>
              <SelectTrigger>
                <SelectValue>{INCLUSION_LABEL[editInclusion]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DEFAULT">Default (auto-attaches)</SelectItem>
                <SelectItem value="OPTIONAL">Optional (PM picks at add-time)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button loading={saving} onClick={() => onSave({ quantity: editQty, inclusion: editInclusion })}>
              Save
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The owner's writes behind one shape. A model keeps its refetch + plain toast; a kit announces its own toast with Undo. */
function useOwnerWrites(owner: AccessoryOwner) {
  const model = useModelAccessoryWrites();
  const kit = useKitAccessoryWrites();
  if (owner.kind === "kit") {
    return {
      add: (v: AddValues) => kit.add(owner.id, v),
      update: (id: string, v: { quantity: number; inclusion: Inclusion }) => kit.update(id, v),
      remove: (id: string) => kit.remove(id),
    };
  }
  return {
    add: (v: AddValues) => model.add(owner.id, { bulkAssetId: v.bulkAssetId as string, quantity: v.quantity, inclusion: v.inclusion }),
    update: (id: string, v: { quantity: number; inclusion: Inclusion }) => model.update(owner.id, id, v),
    remove: (id: string) => model.remove(owner.id, id),
  };
}

type Source = "stock" | "name";
const SOURCE_LABEL: Record<Source, string> = { stock: "Stock item", name: "Typed name" };

/** Add dialog. A kit may also take a typed name (no stock); a model only a bulk asset. Overlays are Radix (Select, Dialog). */
function AddAccessoryDialog({ owner, open, onOpenChange, adding, onAdd }: {
  owner: AccessoryOwner;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  adding: boolean;
  onAdd: (v: AddValues) => Promise<boolean>;
}) {
  const [source, setSource] = useState<Source>("stock");
  const [bulkId, setBulkId] = useState("");
  const [name, setName] = useState("");
  const [qty, setQty] = useState(1);
  const [inclusion, setInclusion] = useState<Inclusion>("DEFAULT");
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const isKit = owner.kind === "kit";

  const { data: availableBulk = [] } = useServerQuery({
    queryKey: ["model-accessory-bulk", orgId, isAuthenticated],
    queryFn: () =>
      convex.query(api.kits.availableBulkAssets, { orgId: orgId as string }) as unknown as Promise<
        Array<{ id: string; assetTag: string; model: { name: string }; availableQuantity: number }>
      >,
    enabled: open && !!orgId && isAuthenticated,
  });
  const typed = isKit && source === "name";
  const ready = typed ? name.trim().length > 0 : !!bulkId;
  const submit = async () => {
    const ok = await onAdd({ ...(typed ? { name } : { bulkAssetId: bulkId }), quantity: qty, inclusion });
    if (!ok) return;
    setSource("stock");
    setBulkId("");
    setName("");
    setQty(1);
    setInclusion("DEFAULT");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add accessory</DialogTitle>
        </DialogHeader>
        <p className="text-caption text-muted">
          Default accessories auto-attach when this {owner.kind} is added to a job
          (the PM can deselect one per line). Optional accessories are offered as
          a pick at add-time and never auto-attach.
        </p>
        <div className="space-y-3 py-2">
          {isKit ? (
            <div className="space-y-2">
              <Label>Accessory is</Label>
              <Select value={source} onValueChange={(v) => setSource(v as Source)}>
                <SelectTrigger aria-label="Accessory is">
                  <SelectValue>{SOURCE_LABEL[source]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="stock">Stock item (bulk asset)</SelectItem>
                  <SelectItem value="name">Typed name (not in inventory)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {typed ? (
            <div className="space-y-2">
              <Label htmlFor="acc-name">Name</Label>
              <Input id="acc-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
            </div>
          ) : (
            <div className="space-y-2">
              <Label>Bulk asset</Label>
              <ComboboxPicker
                value={bulkId}
                onChange={setBulkId}
                options={availableBulk.map((a) => ({
                  value: a.id,
                  label: a.assetTag,
                  description: `${a.model.name} (${a.availableQuantity} available)`,
                }))}
                placeholder="Select a bulk asset..."
                searchPlaceholder="Search bulk assets..."
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="acc-qty">{isKit ? "Quantity" : "Quantity per asset"}</Label>
            <Input id="acc-qty" type="number" min={1} value={qty} onChange={(e) => setQty(Number(e.target.value))} />
          </div>
          <div className="space-y-2">
            <Label>Inclusion</Label>
            <Select value={inclusion} onValueChange={(v) => setInclusion(v as Inclusion)}>
              <SelectTrigger aria-label="Inclusion">
                <SelectValue>{INCLUSION_LABEL[inclusion]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DEFAULT">Default (auto-attaches)</SelectItem>
                <SelectItem value="OPTIONAL">Optional (PM picks at add-time)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button disabled={!ready} loading={adding} onClick={() => void submit()}>
              Add
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ModelAccessoriesManager({ owner, accessories, canEdit = true, onChanged, heading = "Accessories" }: Props) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<AccessoryRow | null>(null);
  const writes = useOwnerWrites(owner);
  const isModel = owner.kind === "model";
  const hasAny = accessories.length > 0;
  /** A model keeps its plain toast + refetch; a kit's write already announced itself (with Undo) and the page is live. */
  const landed = (msg: string) => {
    if (isModel) toast.success(msg);
    onChanged?.();
  };
  const fail = (e: Error) => toast.error(e.message);

  const add = useServerMutation({
    mutationFn: async (v: AddValues) => (await writes.add(v)) !== false,
    onSuccess: (ok) => {
      if (ok === false) return;
      landed("Accessory added");
      setOpen(false);
    },
    onError: fail,
  });
  const remove = useServerMutation({
    mutationFn: async (id: string) => void (await writes.remove(id)),
    onSuccess: () => landed("Accessory removed"),
    onError: fail,
  });
  const update = useServerMutation({
    mutationFn: async (values: { quantity: number; inclusion: Inclusion }) => {
      if (!editing) throw new Error("Nothing to edit");
      return (await writes.update(editing.id, values)) !== false;
    },
    onSuccess: (ok) => {
      if (ok === false) return;
      landed("Accessory updated");
      setEditing(null);
    },
    onError: fail,
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="t-overline text-muted">{heading}</p>
        {canEdit ? (
          <Button size="sm" variant="line" onClick={() => setOpen(true)}>
            <Plus className="mr-1 h-3.5 w-3.5" /> Add
          </Button>
        ) : null}
      </div>

      {!hasAny ? (
        <div className="rounded-[var(--r)] border-2 border-dashed border-line-2 p-4 text-center text-ui-text text-muted">
          <Cable className="mx-auto mb-1 h-5 w-5 opacity-60" />
          No accessories yet. Defaults travel with every {isModel ? "asset of this model" : "copy of this kit"} onto
          jobs automatically; optionals are offered as a pick when adding to a job.
        </div>
      ) : (
        <ul className="space-y-1.5">
          {accessories.map((c) => (
            <li key={c.id} className="flex items-center gap-2 text-ui-text">
              <span className="text-muted select-none">└─</span>
              <span className="font-medium text-ink">
                <span className="t-data tabular-nums">{c.quantity}×</span> {c.label}
              </span>
              <span className="ml-auto text-badge text-muted">
                {INCLUSION_LABEL[c.inclusion ?? "DEFAULT"]}
              </span>
              {canEdit ? (
                <>
                  <Button size="icon" variant="ghost" className="touch-target size-7" aria-label={`Edit ${c.label}`} onClick={() => setEditing(c)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="icon" variant="ghost" className="touch-target size-7" aria-label={`Remove ${c.label}`} onClick={() => remove.mutate(c.id)}>
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {canEdit ? <AddAccessoryDialog owner={owner} open={open} onOpenChange={setOpen} adding={add.isPending} onAdd={(v) => add.mutateAsync(v).catch(() => false)} /> : null}

      {editing && (
        <EditAccessoryDialog
          key={editing.id}
          accessory={editing}
          onClose={() => setEditing(null)}
          onSave={(values) => update.mutate(values)}
          saving={update.isPending}
        />
      )}
    </div>
  );
}
