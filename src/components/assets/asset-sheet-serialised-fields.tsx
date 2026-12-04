"use client";

import { Controller, type UseFormReturn } from "react-hook-form";

import { assetStatusLabels, conditionLabels, supplierOrderStatusLabels, supplierOrderTypeLabels } from "@/lib/status-labels";
import type { AssetFormValues } from "@/lib/validations/asset";
import { SheetField, SheetSection } from "@/components/ui/sheet-parts";
import { AssetTagInput } from "@/components/ui/asset-tag-input";
import { ComboboxPicker } from "@/components/ui/combobox-picker";
import { Input } from "@/components/ui/input";
import { binOptionsFor, joinPlace, splitPlace } from "@/lib/location-bin";
import { TagInput } from "@/components/ui/tag-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CustomFieldsInput } from "@/components/custom-fields/custom-fields-input";
import type { useAssetSheetLookups } from "./use-asset-sheet-lookups";

type Form = UseFormReturn<AssetFormValues>;
type Lookups = ReturnType<typeof useAssetSheetLookups>;
export type SheetDialogKey = "location" | "supplier" | "order";

// SOLD is written only by the sale flow, never picked here (WS11 #950).
// RETIRED is not a pick: Retire and Reinstate are its only paths (the server refuses the move). A retired
// unit being edited still SHOWS its status (the SelectValue's own label) and saves it unchanged.
const STATUS_ORDER = ["AVAILABLE", "CHECKED_OUT", "IN_MAINTENANCE", "RESERVED", "LOST"] as const;
const CONDITION_ORDER = ["NEW", "GOOD", "FAIR", "POOR", "DAMAGED"] as const;

/** `nextTag` (create only): every result prints the tag the new unit would get. The tag counter is org-wide, so it is the same for each model. */
const modelOption = (nextTag?: string) => (m: Lookups["models"][number]) => ({
  value: m.id,
  label: `${m.manufacturer ? `${m.manufacturer} ` : ""}${m.name}`,
  description: m.modelNumber || undefined,
  // A badge, not the description: the description is searchable, and every model would match its own next tag.
  badge: nextTag ? <span className="t-mono text-caption text-muted">{nextTag}</span> : undefined,
});
const locationOption = (l: Lookups["locations"][number]) => ({ value: l.id, label: l.parent ? `${l.parent.name} → ${l.name}` : l.name, description: l.type });

const dateText =(d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d as string | undefined));

export function IdentityFields({ form, lookups, editing, taken, onCheckTag, onTagChange, onNewModel }: {
  form: Form; lookups: Lookups; editing: boolean; taken: string | null;
  onCheckTag: (tag: string) => void; onTagChange: () => void; onNewModel: () => void;
}) {
  const { errors } = form.formState;
  return (
    <SheetSection title="Identity" hint="What it is and how you'll find it.">
      <div data-tour-anchor="tour-asset-model-field">
        <SheetField label="Equipment model" required error={errors.modelId?.message}>
          <Controller control={form.control} name="modelId" render={({ field }) => (
            <ComboboxPicker value={field.value || ""} onChange={field.onChange} options={lookups.models.map(modelOption(editing ? undefined : form.watch("assetTag") || undefined))}
              placeholder="Select a model…" searchPlaceholder="Type a model, Enter picks the top result" emptyMessage="No models found."
              enterPicksFirst onCreateNew={onNewModel} createNewLabel="New model" />
          )} />
        </SheetField>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <SheetField label="Asset tag" htmlFor="asset-tag" required error={errors.assetTag?.message ?? taken ?? undefined} hint={editing ? undefined : "Pre-filled from your next sequence. Edit it or scan a label."}>
          <AssetTagInput
            id="asset-tag"
            {...form.register("assetTag", { onBlur: (e) => onCheckTag(e.target.value), onChange: onTagChange })}
            onScan={(val) => { form.setValue("assetTag", val, { shouldDirty: true }); onCheckTag(val); }}
            aria-invalid={!!errors.assetTag}
            placeholder="Asset tag"
            className="font-mono"
          />
        </SheetField>
        <SheetField label="Serial number" htmlFor="asset-serial" error={errors.serialNumber?.message}>
          <Input id="asset-serial" {...form.register("serialNumber")} placeholder="Serial number" />
        </SheetField>
      </div>
      <SheetField label="Custom name" htmlFor="asset-name" hint="An optional friendly name, e.g. FOH Console 1." error={errors.customName?.message}>
        <Input id="asset-name" {...form.register("customName")} placeholder="e.g. FOH Console 1" />
      </SheetField>
    </SheetSection>
  );
}

export function ConditionFields({ form, lookups, onNewLocation }: { form: Form; lookups: Lookups; onNewLocation: () => void }) {
  return (
    <SheetSection title="Condition & location" hint="Where it lives and what shape it's in.">
      <div className="grid gap-4 sm:grid-cols-2">
        <SheetField label="Status">
          <Controller control={form.control} name="status" render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger><SelectValue>{assetStatusLabels[field.value ?? "AVAILABLE"] ?? "Available"}</SelectValue></SelectTrigger>
              <SelectContent>{STATUS_ORDER.map((s) => <SelectItem key={s} value={s}>{assetStatusLabels[s]}</SelectItem>)}</SelectContent>
            </Select>
          )} />
        </SheetField>
        <SheetField label="Condition">
          <Controller control={form.control} name="condition" render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger><SelectValue>{conditionLabels[field.value ?? "NEW"] ?? "New"}</SelectValue></SelectTrigger>
              <SelectContent>{CONDITION_ORDER.map((c) => <SelectItem key={c} value={c}>{conditionLabels[c]}</SelectItem>)}</SelectContent>
            </Select>
          )} />
        </SheetField>
      </div>
      <LocationBinFields form={form} lookups={lookups} onNewLocation={onNewLocation} />
    </SheetSection>
  );
}

/** Location and Bin are two selects over the ONE stored `locationId` (a bin is a child location): the bin when picked, else the location. */
function LocationBinFields({ form, lookups, onNewLocation }: { form: Form; lookups: Lookups; onNewLocation: () => void }) {
  const stored = form.watch("locationId");
  const { locationId, binId } = splitPlace(lookups.locations, stored || undefined);
  const roots = lookups.locations.filter((l) => !l.parentId);
  const bins = binOptionsFor(lookups.locations, locationId);
  const set = (loc: string, bin: string) => form.setValue("locationId", joinPlace(loc, bin), { shouldDirty: true });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <SheetField label="Location">
        <ComboboxPicker value={locationId} onChange={(v) => set(v, "")} options={roots.map(locationOption)}
          placeholder="No location" searchPlaceholder="Search locations…" emptyMessage="No locations found."
          onCreateNew={onNewLocation} createNewLabel="New location" allowClear />
      </SheetField>
      <SheetField label="Bin" hint={locationId && bins.length === 0 ? "This location has no bins." : undefined}>
        <ComboboxPicker value={binId} onChange={(v) => set(locationId, v)}
          options={bins.map((b) => ({ value: b.id, label: b.label }))}
          placeholder={locationId ? "No bin" : "Pick a location first"} searchPlaceholder="Search bins…" emptyMessage="No bins here."
          allowClear />
      </SheetField>
    </div>
  );
}

/** Owner: an org member OR free text (the prototype's `Owned` / `Sub-hire (Chameleon)`); both blank means Owned. */
function OwnerFields({ form, lookups }: { form: Form; lookups: Lookups }) {
  const { errors } = form.formState;
  const member = form.watch("ownerUserId");
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <SheetField label="Owner" hint="Blank means Owned.">
        <Controller control={form.control} name="ownerUserId" render={({ field }) => (
          <ComboboxPicker value={field.value || ""} onChange={(v) => { field.onChange(v); if (v) form.setValue("ownerName", "", { shouldDirty: true }); }}
            options={lookups.members.map((m) => ({ value: m.id, label: m.name }))}
            placeholder="Owned" searchPlaceholder="Search team…" emptyMessage="No team members." allowClear />
        )} />
      </SheetField>
      <SheetField label="Or someone else" htmlFor="asset-owner-name" error={errors.ownerName?.message as string | undefined} hint="e.g. Sub-hire (Chameleon).">
        <Input id="asset-owner-name" disabled={!!member} maxLength={200} {...form.register("ownerName")} placeholder="Owner name" />
      </SheetField>
    </div>
  );
}

/** Picking an order fills the price and date the person left blank (never overwrites what they typed). */
function applyOrder(form: Form, o: Lookups["supplierOrders"][number] | undefined) {
  if (!o) return form.setValue("purchaseOrderNumber", "");
  form.setValue("purchaseOrderNumber", o.orderNumber);
  if (!form.getValues("purchasePrice") && o.total != null) form.setValue("purchasePrice", Number(o.total));
  if (!form.getValues("purchaseDate") && o.orderDate) form.setValue("purchaseDate", new Date(o.orderDate).toISOString().slice(0, 10));
}

export function PurchaseFields({ form, lookups, initial, supplierId, onOpen }: {
  form: Form; lookups: Lookups; initial: AssetFormValues; supplierId: string | undefined; onOpen: (d: SheetDialogKey) => void;
}) {
  const { errors } = form.formState;
  const prior = form.watch("purchaseOrderNumber");
  const orderId = form.watch("supplierOrderId");
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <SheetField label="Purchase date" htmlFor="asset-pdate" error={errors.purchaseDate?.message as string | undefined}>
          <Input id="asset-pdate" type="date" defaultValue={dateText(initial.purchaseDate)} {...form.register("purchaseDate")} />
        </SheetField>
        <SheetField label="Purchase price ($)" htmlFor="asset-price" hint="Leave blank if unknown." error={errors.purchasePrice?.message as string | undefined}>
          <Input id="asset-price" type="number" step="0.01" min="0" inputMode="decimal" {...form.register("purchasePrice")} placeholder="0.00" />
        </SheetField>
        <SheetField label="Supplier">
          <Controller control={form.control} name="supplierId" render={({ field }) => (
            <ComboboxPicker value={field.value || ""}
              onChange={(val) => { field.onChange(val); if (val !== field.value) { form.setValue("supplierOrderId", ""); form.setValue("purchaseOrderNumber", ""); } }}
              options={lookups.suppliers.map((s) => ({ value: s.id, label: s.name, description: s.contactName || undefined }))}
              placeholder="No supplier" searchPlaceholder="Search suppliers…" emptyMessage="No suppliers found."
              onCreateNew={() => onOpen("supplier")} createNewLabel="New supplier" allowClear />
          )} />
        </SheetField>
        {supplierId ? (
          <SheetField label="Order #" hint={!orderId && prior ? `Previously recorded as "${prior}".` : undefined}>
            <Controller control={form.control} name="supplierOrderId" render={({ field }) => (
              <ComboboxPicker value={field.value || ""}
                onChange={(val) => { field.onChange(val); applyOrder(form, lookups.supplierOrders.find((x) => x.id === val)); }}
                options={lookups.supplierOrders.map((o) => ({ value: o.id, label: o.orderNumber, description: `${supplierOrderTypeLabels[o.type] ?? o.type} · ${supplierOrderStatusLabels[o.status] ?? o.status}` }))}
                placeholder="No order" searchPlaceholder="Search orders…" emptyMessage="No orders for this supplier yet."
                onCreateNew={() => onOpen("order")} createNewLabel="New order" allowClear />
            )} />
          </SheetField>
        ) : null}
        <SheetField label="Warranty expiry" htmlFor="asset-warranty" error={errors.warrantyExpiry?.message as string | undefined}>
          <Input id="asset-warranty" type="date" defaultValue={dateText(initial.warrantyExpiry)} {...form.register("warrantyExpiry")} />
        </SheetField>
      </div>
      <OwnerFields form={form} lookups={lookups} />
      <Controller name="customFieldValues" control={form.control} render={({ field }) => (
        <CustomFieldsInput entityType="ASSET" values={(field.value as Record<string, string>) ?? {}} onChange={field.onChange} />
      )} />
      <SheetField label="Tags">
        <Controller name="tags" control={form.control} render={({ field }) => (
          <TagInput value={field.value ?? []} onChange={field.onChange} suggestions={lookups.orgTags} placeholder="Add tags…" />
        )} />
      </SheetField>
    </>
  );
}
