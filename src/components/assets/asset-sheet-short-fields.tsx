"use client";

import { Controller, type UseFormReturn } from "react-hook-form";

import { conditionLabels } from "@/lib/status-labels";
import type { AssetFormValues } from "@/lib/validations/asset";
import { SheetField } from "@/components/ui/sheet-parts";
import { AssetTagInput } from "@/components/ui/asset-tag-input";
import { ComboboxPicker } from "@/components/ui/combobox-picker";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { useAssetSheetLookups } from "./use-asset-sheet-lookups";

type Lookups = ReturnType<typeof useAssetSheetLookups>;
const CONDITIONS = ["NEW", "GOOD", "FAIR", "POOR", "DAMAGED"] as const;

/**
 * The short New-asset sheet the model page opens (mockup `assetSheetHtml`): the model is fixed, so the
 * form is Tag, Serial number, Location, Condition, Purchase price and the (read-only) test and tag line.
 * Rates, accessories and checks come from the model; a blank purchase price uses the model default (the
 * same cost chain the ROI reads). It writes through the SAME `useSerialisedSave` as the full sheet.
 * Test and tag due is not an asset field: the schedule registers on the first test, so the box is a hint.
 */
export function ShortAssetFields({ form, lookups, taken, onCheckTag, onTagChange, onNewLocation, requiresTestAndTag }: {
  form: UseFormReturn<AssetFormValues>;
  lookups: Lookups;
  taken: string | null;
  onCheckTag: (tag: string) => void;
  onTagChange: () => void;
  onNewLocation: () => void;
  requiresTestAndTag: boolean;
}) {
  const { errors } = form.formState;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <SheetField label="Tag" htmlFor="asset-tag" required error={errors.assetTag?.message ?? taken ?? undefined} hint="Suggested from the last tag">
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
        <Input id="asset-serial" {...form.register("serialNumber")} placeholder="From the unit's plate" className="font-mono" />
      </SheetField>
      <SheetField label="Location">
        <Controller control={form.control} name="locationId" render={({ field }) => (
          <ComboboxPicker value={field.value || ""} onChange={field.onChange}
            options={lookups.locations.map((l) => ({ value: l.id, label: l.parent ? `${l.parent.name} → ${l.name}` : l.name, description: l.type }))}
            placeholder="No location" searchPlaceholder="Search locations…" emptyMessage="No locations found."
            onCreateNew={onNewLocation} createNewLabel="New location" allowClear />
        )} />
      </SheetField>
      <SheetField label="Condition">
        <Controller control={form.control} name="condition" render={({ field }) => (
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger><SelectValue>{conditionLabels[field.value ?? "NEW"] ?? "New"}</SelectValue></SelectTrigger>
            <SelectContent>{CONDITIONS.map((c) => <SelectItem key={c} value={c}>{conditionLabels[c]}</SelectItem>)}</SelectContent>
          </Select>
        )} />
      </SheetField>
      <SheetField label="Purchase price ($)" htmlFor="asset-price" hint="Blank uses the model default" error={errors.purchasePrice?.message as string | undefined}>
        <Input id="asset-price" type="number" step="0.01" min="0" inputMode="decimal" {...form.register("purchasePrice")} placeholder="Model default" />
      </SheetField>
      <SheetField label="Test & tag due" htmlFor="asset-tt">
        <Input id="asset-tt" disabled placeholder={requiresTestAndTag ? "Set on first test" : "Not required"} />
      </SheetField>
    </div>
  );
}
