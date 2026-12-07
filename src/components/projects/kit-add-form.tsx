"use client";

/**
 * Kit add form — the body of the "Add Kit to Project" flow, extracted
 * from equipment-tab.tsx so it can be embedded both in its own dialog and
 * in the unified add dialog (Phase 4 of cross-type unification).
 *
 * Renders the kit picker, availability warning, pricing-mode radio, optional
 * unit-price input, and the Add Kit submit button. No Dialog wrapper — the
 * caller supplies that.
 */

import { useMemo, useState } from "react";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { refreshProjectDetail } from "@/hooks/use-project-detail";
import { useServerQuery } from "@/hooks/use-server-query";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";

import { cn, focusRing } from "@/lib/utils";
import { checkKitAvailability } from "@/server/line-items";
import { useLineItemWrites } from "@/hooks/use-line-item-writes";
import { DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ComboboxPicker } from "@/components/ui/combobox-picker";
import { PlacementFields } from "./placement-fields";
import {
  Accordion, AccordionContent, AccordionItem, AccordionTrigger,
} from "@/components/ui/accordion";
import { SectionTitle, Field, DiscountField, TaxRateField, resolveDiscountAmount, type DiscountMode } from "./line-item-form-fields";
import type { CategoryData } from "./equipment-rows";
import { useActiveOrganization } from "@/lib/auth-client";
import { useKitSearch, useKit } from "@/hooks/use-kits";
import { useCategories } from "@/hooks/use-categories";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useKitAccessoryDetails } from "@/hooks/use-kit-accessory-details";
import type { CustomAccessoryInput } from "@/hooks/use-line-item-writes";
import { derivePlanToSave } from "@/lib/accessory-plan-editor";
import { AccessorySelectionFields } from "./accessory-selection-fields";

type KitPricingMode = "KIT_PRICE" | "ITEMIZED";

export interface KitAddFormProps {
  projectId: string;
  rentalStartDate?: Date;
  rentalEndDate?: Date;
  /** Pre-set category for the line item. */
  categoryId?: string;
  /** Pre-set group for the line item. */
  groupId?: string;
  /** Available categories (with groups) for the shared placement picker. */
  categories?: CategoryData[];
  /** Human-readable label like "Audio > PA System" when adding inside a group. */
  targetLabel?: string;
  /** Invalidate queries after a successful add. */
  onInvalidate: () => void;
  /** Close the surrounding dialog. */
  onClose: () => void;
  /** #1221 follow-up — the version this new kit lands on (the version
   *  currently being viewed on the Equipment tab). Absent = live. */
  versionId?: string;
}

export function KitAddForm({
  projectId,
  rentalStartDate,
  rentalEndDate,
  categoryId,
  groupId,
  categories,
  targetLabel,
  onInvalidate,
  onClose,
  versionId,
}: KitAddFormProps) {
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const lineItemWrites = useLineItemWrites();

  const [selectedKitId, setSelectedKitId] = useState("");
  // The kit's extras: Defaults ride along unless unticked (with a typed reason), Optionals only when ticked.
  const kitExtras = useKitAccessoryDetails(selectedKitId || undefined) ?? [];
  const [extraSelection, setExtraSelection] = useState<Record<string, boolean>>({});
  const [extraReasons, setExtraReasons] = useState<Record<string, string>>({});
  const [extraCustom, setExtraCustom] = useState<CustomAccessoryInput[]>([]);
  const pickKit = (id: string) => {
    setSelectedKitId(id);
    setExtraSelection({});
    setExtraReasons({});
    setExtraCustom([]);
  };
  const [kitPricingMode, setKitPricingMode] = useState<KitPricingMode>("KIT_PRICE");
  const [kitUnitPrice, setKitUnitPrice] = useState("");
  const [kitDiscount, setKitDiscount] = useState("");
  const [kitDiscountMode, setKitDiscountMode] = useState<DiscountMode>("$");
  // T3 (#1091) — per-line tax rate override on the kit's PARENT line only,
  // same KIT_PRICE-only scope as discount above (an ITEMIZED kit's parent
  // row carries no price/revenue, so a rate on it would do nothing).
  const [kitTaxRate, setKitTaxRate] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState(categoryId ?? "");
  const [selectedGroupId, setSelectedGroupId] = useState(groupId ?? "");

  // Phase 7 — native INDEXED kit search (name OR assetTag, prep excluded server-side,
  // bounded + reactive) instead of loading the whole org list to JS-filter. Debounced
  // as the user types; re-apply the active filter + resolve the category name.
  const [kitQuery, setKitQuery] = useState("");
  const debouncedKitQuery = useDebouncedValue(kitQuery, 200);
  const kits = useKitSearch(orgId, debouncedKitQuery);
  const orgCategories = useCategories(orgId);
  const kitOptions = useMemo(() => {
    const categoryNameById = new Map((orgCategories ?? []).map((c) => [c.id, c.name]));
    return (kits ?? [])
      .filter((kit) => kit.isActive === true)
      .map((kit) => ({
        value: kit.id,
        label: `${kit.assetTag} - ${kit.name}`,
        description: kit.categoryId ? categoryNameById.get(kit.categoryId) : undefined,
      }));
  }, [kits, orgCategories]);
  // Resolve the selected kit's label directly (it may not be in the current search page).
  const selectedKit = useKit(selectedKitId || undefined);
  const selectedKitLabel = selectedKit ? `${selectedKit.assetTag} - ${selectedKit.name}` : undefined;

  const { data: kitAvailability } = useServerQuery({
    queryKey: ["kit-availability", orgId, selectedKitId, projectId],
    queryFn: () =>
      checkKitAvailability(
        selectedKitId,
        rentalStartDate ?? new Date(),
        rentalEndDate ?? new Date(),
        projectId
      ),
    enabled: !!selectedKitId,
  });

  // Computed outside mutationFn so the mutation call itself stays a
  // straight-line pass-through (R-3.6 — keeps mutationFn's own complexity low).
  const kitUnitPriceResolved =
    kitPricingMode === "KIT_PRICE" && kitUnitPrice ? parseFloat(kitUnitPrice) : undefined;
  // Discount is only meaningful alongside a flat KIT_PRICE unitPrice.
  const kitDiscountResolved =
    kitPricingMode === "KIT_PRICE" && kitUnitPriceResolved != null
      ? resolveDiscountAmount(kitDiscountMode, kitDiscount, kitUnitPriceResolved)
      : undefined;
  const kitTaxRateResolved =
    kitPricingMode === "KIT_PRICE" && kitTaxRate !== "" ? parseFloat(kitTaxRate) : undefined;
  const effectiveCategoryId = (categoryId || selectedCategoryId) || undefined;
  const effectiveGroupId = (groupId || selectedGroupId) || undefined;
  // kitLabel = "<assetTag> - <name>" (what the server derives from the fetched kit if
  // this resolves empty). Prefer the resolved selected-kit label; fall back to the
  // search option.
  const resolvedKitLabel =
    selectedKitLabel ?? kitOptions.find((o) => o.value === selectedKitId)?.label ?? "";

  const addKitMut = useServerMutation({
    // Browser-direct native path. addKitNative expands the parent + member children +
    // recalc + audit + collab atomically; reactive useQuery renders the new rows.
    mutationFn: () =>
      lineItemWrites.addKit(projectId, selectedKitId, {
        pricingMode: kitPricingMode,
        unitPrice: kitUnitPriceResolved,
        discount: kitDiscountResolved,
        // #1012 — persist the entry shape alongside the resolved amount.
        discountMode: kitDiscountMode,
        taxRate: kitTaxRateResolved,
        groupName: undefined,
        categoryId: effectiveCategoryId,
        groupId: effectiveGroupId,
        kitLabel: resolvedKitLabel,
        versionId,
        // Omitted when the kit has no extras and none were typed: the server's default plan applies.
        accessoryPlan: kitExtras.length > 0 || extraCustom.length > 0
          ? derivePlanToSave(kitExtras, extraSelection, extraReasons, extraCustom)
          : undefined,
      }),
    onSuccess: () => {
      onInvalidate();
      refreshProjectDetail(projectId);
      toast.success("Kit added to job");
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const unavailable = !!selectedKitId && kitAvailability && !kitAvailability.available;

  return (
    <>
      <div className="space-y-6 py-2">
        {targetLabel && (
          <div className="rounded-[var(--r)] border border-line bg-paper-2/50 px-3 py-2 text-caption text-ink-2">
            Adding to <span className="font-medium text-ink">{targetLabel}</span>
          </div>
        )}

        {/* Kit */}
        <section className="space-y-4">
          <SectionTitle title="Kit" hint="Pick a kit to add to this job." />
          <Field label="Kit" required>
            <ComboboxPicker
              value={selectedKitId}
              onChange={pickKit}
              options={kitOptions}
              onSearchChange={setKitQuery}
              loading={kits === undefined}
              selectedLabel={selectedKitLabel}
              placeholder="Search kits…"
              searchPlaceholder="Search by tag or name…"
              emptyMessage="No kits found."
            />
          </Field>

          {unavailable && (
            <div className="flex items-start gap-2 rounded-[var(--r)] border-l-[3px] border-t-out bg-out-soft px-3 py-2 text-caption text-t-out">
              <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
              <span>Kit is unavailable: {kitAvailability!.conflictsWith}</span>
            </div>
          )}
        </section>

        {selectedKitId && kitExtras.length > 0 && (
          <section className="space-y-4 border-t border-line pt-5">
            <SectionTitle title="Extras" hint="Which of the kit's extras go on this job. They are never charged." />
            <AccessorySelectionFields
              accessories={kitExtras}
              quantity={1}
              selection={extraSelection}
              onSelectionChange={setExtraSelection}
              excludeReasons={extraReasons}
              onExcludeReasonsChange={setExtraReasons}
              custom={extraCustom}
              onCustomChange={setExtraCustom}
              showHeading={false}
              ownerNoun="copy of this kit"
            />
          </section>
        )}

        {/* Pricing */}
        <section className="space-y-4 border-t border-line pt-5">
          <SectionTitle title="Pricing" hint="Charge the kit as one line or itemise its contents." />
          <Field label="Pricing mode">
            <div className="grid grid-cols-2 gap-2">
              <PricingModeOption
                label="Kit price"
                hint="One price for the whole kit."
                selected={kitPricingMode === "KIT_PRICE"}
                onSelect={() => setKitPricingMode("KIT_PRICE")}
              />
              <PricingModeOption
                label="Itemized"
                hint="Each item priced individually."
                selected={kitPricingMode === "ITEMIZED"}
                onSelect={() => setKitPricingMode("ITEMIZED")}
              />
            </div>
          </Field>

          {kitPricingMode === "KIT_PRICE" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Unit price ($)">
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={kitUnitPrice}
                  onChange={(e) => setKitUnitPrice(e.target.value)}
                />
              </Field>
              <DiscountField
                value={kitDiscount}
                onValueChange={setKitDiscount}
                mode={kitDiscountMode}
                onModeChange={setKitDiscountMode}
              />
            </div>
          )}
          {kitPricingMode === "KIT_PRICE" && (
            <Accordion type="single" collapsible>
              <AccordionItem value="tax-rate" className="border-line">
                <AccordionTrigger>Advanced: tax rate</AccordionTrigger>
                <AccordionContent>
                  <div className="pt-1">
                    <TaxRateField value={kitTaxRate} onValueChange={setKitTaxRate} />
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          )}
        </section>

        {/* Placement — same Category + Group picker as the other add screens.
            Hidden when launched from a specific category/group context. */}
        {!targetLabel && categories && categories.length > 0 && (
          <section className="space-y-4 border-t border-line pt-5">
            <SectionTitle title="Placement" hint="Where the kit lands on the job." />
            <PlacementFields
              categories={categories}
              categoryId={selectedCategoryId}
              groupId={selectedGroupId}
              onChange={({ categoryId, groupId }) => {
                setSelectedCategoryId(categoryId);
                setSelectedGroupId(groupId);
              }}
            />
          </section>
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="line" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          onClick={() => addKitMut.mutate()}
          loading={addKitMut.isPending}
          disabled={!selectedKitId || !!unavailable || !lineItemWrites.enabled}
        >
          Add kit
        </Button>
      </DialogFooter>
    </>
  );
}

// ─── Local helpers ───────────────────────────────────────────────

function PricingModeOption({
  label, hint, selected, onSelect,
}: {
  label: string; hint: string; selected: boolean; onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "flex flex-col items-start gap-0.5 rounded-[var(--r)] border-2 px-3 py-2 text-left transition-colors",
        focusRing,
        selected
          ? "border-red bg-red-soft"
          : "border-line bg-paper-2/50 hover:border-line-2",
      )}
    >
      <span className={cn("text-ui-text font-medium", selected ? "text-ink" : "text-ink-2")}>
        {label}
      </span>
      <span className="t-micro text-muted">{hint}</span>
    </button>
  );
}
