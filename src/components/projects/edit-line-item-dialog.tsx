"use client";

/**
 * Edit-line-item dialog — description, quantity, unit price, discount,
 * placement (category/group), the optional flag, notes, and the overbook
 * confirmation flow. Rebuilt on the equipment-add-form reference pattern
 * (#883): RHF + zodResolver(lineItemSchema), the shared SectionTitle/Field/
 * DiscountField primitives, and PlacementFields — closing the biggest gap
 * called out in the issue (this dialog previously had NO placement or
 * isOptional editing at all, and silently reset isOptional to false on
 * every save since it was never included in the submitted payload).
 *
 * Accessories have ONE editor, `EditAccessoryPlanDialog` (spec §7.2): this
 * dialog only offers an "Edit accessories" button that hands the line to it via
 * `onEditAccessories` (the row's ⋯ opens the same dialog). There is no second
 * picker here and no plan save riding the line patch.
 *
 * State + the availability query live inside the body keyed by
 * item.id so re-opening for a different row remounts the body and
 * seeds fresh from the new item. Parent owns updateLineItemMut and
 * receives the computed payload via onSubmit; placement changes go
 * through a separate `onMove` callback since they're a different
 * mutation (groupWrites.moveLineItem) with its own slot/suggested-price
 * side effects — mirrors how EditGroupDialog fires price as a second,
 * independent call alongside its main update.
 */

import { useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useServerQuery } from "@/hooks/use-server-query";
import { AlertTriangle } from "lucide-react";

import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LockedField } from "@/components/ui/locked-field";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { checkAvailability } from "@/server/line-items";
import { lineItemSchema, type LineItemFormValues } from "@/lib/validations/line-item";
import { XeroAccountCodeField, XeroTaxTypeField } from "@/components/settings/xero-coding-fields";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { useXeroLinked } from "@/hooks/use-xero-linked";
import { PlacementFields } from "./placement-fields";
import { canEditAccessoryPlan } from "@/lib/accessory-plan-eligibility";
import { canExcludeFromRoi } from "@/lib/roi";
import { internalSourceLabel } from "@/lib/vocabulary";
import { canBeMarkedInternal } from "../../../convex/lib/internalLine";
import { OptionalInternalFields } from "./optional-internal-fields";
import {
  SectionTitle,
  Field,
  DiscountField,
  TaxRateField,
  type DiscountMode,
} from "./line-item-form-fields";
import {
  initialDiscountEntry,
  buildLineItemFormDefaults,
  computeEditLineItemPayload,
  type EditLineItemPayload,
} from "@/lib/line-item-edit-payload";
import type { LineItemData, CategoryData } from "./equipment-rows";
import { plural } from "@/lib/plural";

export type { EditLineItemPayload } from "@/lib/line-item-edit-payload";

export interface EditLineItemPlacement {
  categoryId: string | null;
  groupId: string | null;
}

interface EditLineItemDialogProps {
  /** Line item being edited. Null closes the dialog. */
  item: LineItemData | null;
  projectId: string;
  rentalStartDate?: Date | null;
  rentalEndDate?: Date | null;
  /** Active organization id — used in the availability query key. */
  orgId?: string;
  /** Categories (+ groups) for the placement picker. Omit/empty to hide
   *  the Placement section (e.g. when categories haven't loaded yet). */
  categories?: CategoryData[];
  /** The item's current category/group, resolved by the caller from where
   *  in the tree the row was clicked (line items don't carry categoryId/
   *  groupId directly — the tree position IS the placement). */
  initialCategoryId?: string;
  initialGroupId?: string;
  isPending: boolean;
  onClose: () => void;
  /** May return the in-flight write; a `void` return is fine too. */
  onSubmit: (
    id: string,
    data: EditLineItemPayload,
    allowOverbook: boolean,
    baseUpdatedAt?: string | number | null,
  ) => void | Promise<unknown>;
  /** Opens `EditAccessoryPlanDialog` for this line (the ONE accessory editor).
   *  Omitted hides the Accessories row. */
  onEditAccessories?: (item: LineItemData) => void;
  /** The kit line's kit has at least one extra (the same fact the row ⋯ uses); ignored for non-kit lines. */
  kitHasAccessories?: boolean;
  /** The Reporting section's `Exclude from ROI` (the same write the row menu runs). Fired from Save, and only when
   *  the box was changed, exactly like the placement move; omitted hides the section. */
  onToggleRoi?: (item: LineItemData) => void;
  /** `Mark internal` / `Make it billable` (the same `setInternalNative` write the row menu runs; a patch never carries the
   *  flag). Fired from Save, and only when the box was changed; omitted hides the box. May return the in-flight write. */
  onToggleInternal?: (item: LineItemData) => void | boolean | Promise<boolean | void>;
  /** Fired separately from onSubmit only when the placement picker's value
   *  differs from initialCategoryId/initialGroupId — a no-op move is never
   *  sent. Omitted (or the Placement section hidden) when the item is a kit
   *  child, which moves with its parent kit rather than independently. */
  onMove?: (id: string, placement: EditLineItemPlacement) => void;
  /** #990 — money fields render read-only via `<LockedField>` when true (the
   *  same condition the server's `defaultToZero` force-zeros new prices under). */
  locked?: boolean;
  lockReason?: string;
  onUnlockExit?: () => void;
}

export function EditLineItemDialog(props: EditLineItemDialogProps) {
  return (
    <Sheet open={props.item != null} onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <SheetContent side="right" className="flex w-full flex-col sm:max-w-md">
        {props.item && (
          <EditLineItemDialogBody key={props.item.id} {...props} item={props.item} />
        )}
      </SheetContent>
    </Sheet>
  );
}

/**
 * Runs the item save and the Internal toggle in the order the server needs. Optional and Internal exclude each
 * other, so leaving Internal comes BEFORE a patch that ticks Optional, and joining Internal comes AFTER a patch
 * that unticks it. `onSubmit` may hand back a rejecting promise (the parent's `mutateAsync` rethrows after its own
 * error toast); it is swallowed so a plain edit doesn't surface an unhandled rejection.
 */
function runSaveAroundInternal(save: () => unknown, internalChanged: boolean, internalOn: boolean, toggle: () => unknown): void {
  const internalFirst = internalChanged && !internalOn;
  // `false` = the Internal write failed and already said so: do not save on top of it.
  const written = internalFirst ? Promise.resolve(toggle()).then((ok) => (ok === false ? undefined : save())) : save();
  void Promise.resolve(written)
    .then(() => (internalChanged && !internalFirst ? toggle() : undefined))
    .catch(() => {});
}

/** The new placement when the category / group the form holds differs from where the line started; else null. */
function placementMove(
  next: { categoryId?: string | null; groupId?: string | null },
  initial: { categoryId?: string | null; groupId?: string | null },
): { categoryId: string | null; groupId: string | null } | null {
  const categoryId = next.categoryId || null;
  const groupId = next.groupId || null;
  const changed = (initial.categoryId ?? null) !== categoryId || (initial.groupId ?? null) !== groupId;
  return changed ? { categoryId, groupId } : null;
}

function EditLineItemDialogBody({
  item,
  kitHasAccessories,
  projectId,
  rentalStartDate,
  rentalEndDate,
  orgId,
  categories,
  initialCategoryId,
  initialGroupId,
  isPending,
  onClose,
  onSubmit,
  onMove,
  onEditAccessories,
  onToggleRoi,
  onToggleInternal,
  locked,
  lockReason,
  onUnlockExit,
}: EditLineItemDialogProps & { item: LineItemData }) {
  const xeroLinked = useXeroLinked();

  const initialDiscount = initialDiscountEntry(item);

  const form = useForm<LineItemFormValues>({
    resolver: zodResolver(lineItemSchema),
    defaultValues: buildLineItemFormDefaults(item),
  });
  const [discountMode, setDiscountMode] = useState<DiscountMode>(initialDiscount.mode);
  const [overbookConfirmed, setOverbookConfirmed] = useState(false);

  // Placement — kit children move with their parent kit, not independently.
  const canEditPlacement = !item.isKitChild && !!onMove && !!categories?.length;
  const [categoryId, setCategoryId] = useState(initialCategoryId ?? "");
  const [groupId, setGroupId] = useState(initialGroupId ?? "");

  // Reporting: ROI is internal attribution only (no client-visible money), so it stays editable on a locked job.
  const showReporting = !!onToggleRoi && canExcludeFromRoi(item);
  const [roiExcluded, setRoiExcluded] = useState(!!item.excludeFromRoi);

  // Internal: the line's OWN flag is the box; a verdict inherited from a category / group / kit is shown as words.
  const ownInternal = item.internalSource === "line";
  const [internalOn, setInternalOn] = useState(ownInternal);
  const showInternal = !!onToggleInternal && (ownInternal || canBeMarkedInternal({ ...item, isOptional: false }).ok);
  const inheritedInternal = item.internal && !ownInternal ? internalSourceLabel(item.internalSource ?? "category") : undefined;

  // Accessories — same eligibility the row ⋯ uses; the server's
  // `assertLineOwnsAccessoryPlan` re-checks regardless (UX only).
  const showAccessories = !!onEditAccessories && canEditAccessoryPlan({ ...item, kitHasAccessories });

  // Optimistic-concurrency baseline — captured once when the editor opens
  // (the body remounts per item.id, so the initializer runs fresh each open).
  const [baseUpdatedAt] = useState<string | number | null>(() => {
    const u = item.updatedAt;
    if (u == null) return null;
    return u instanceof Date ? u.toISOString() : u;
  });

  // Availability query — only runs for model-backed items. Same query
  // key shape as the equipment add form's check so React Query
  // deduplicates the request.
  const { data: availability } = useServerQuery({
    queryKey: [
      "availability",
      orgId,
      item.modelId ?? null,
      rentalStartDate?.toISOString() ?? null,
      rentalEndDate?.toISOString() ?? null,
      projectId,
    ],
    queryFn: () =>
      checkAvailability(
        item.modelId!,
        rentalStartDate ?? null,
        rentalEndDate ?? null,
        projectId,
      ),
    enabled: !!item.modelId,
  });

  // "Available for this edit" = the server-computed usable pool minus
  // all overlapping bookings (including this item), plus the item's own
  // quantity added back. Matches the add dialog and agrees with the
  // overbook badge.
  const availableForEdit =
    availability ? availability.available + item.quantity : null;

  const requestedQty = Number(form.watch("quantity")) || 1;
  const isOverbooked =
    availableForEdit != null && requestedQty > availableForEdit;

  function handleSave(data: LineItemFormValues) {
    const save = () =>
      onSubmit(item.id, computeEditLineItemPayload(item, data, discountMode), overbookConfirmed, baseUpdatedAt);
    runSaveAroundInternal(save, showInternal && internalOn !== ownInternal, internalOn, () => onToggleInternal!(item));

    if (showReporting && roiExcluded !== !!item.excludeFromRoi) onToggleRoi!(item);

    if (canEditPlacement) {
      const move = placementMove({ categoryId, groupId }, { categoryId: initialCategoryId, groupId: initialGroupId });
      if (move) onMove!(item.id, move);
    }
  }

  return (
    <>
      <SheetHeader>
        <SheetTitle>Edit Item</SheetTitle>
      </SheetHeader>

      <form
        onSubmit={form.handleSubmit(handleSave)}
        className="flex min-h-0 flex-1 flex-col"
      >
       <div className="flex-1 space-y-6 overflow-y-auto px-4 pb-4">
        {/* Item */}
        <section className="space-y-4">
          <SectionTitle title="Item" hint="Description and how much of it." />
          <Field label="Description" htmlFor="edit-description">
            <Input id="edit-description" {...form.register("description")} />
          </Field>
          <Field label="Quantity" htmlFor="edit-quantity">
            <Input
              id="edit-quantity"
              type="number"
              min={1}
              {...form.register("quantity")}
            />
          </Field>

          {availability && item.modelId && (
            <div className="space-y-1 rounded-[var(--r)] border border-line bg-paper-2/50 p-3 text-caption">
              <p className={isOverbooked ? "text-t-out" : "text-muted"}>
                <span className="t-data font-semibold">{availableForEdit ?? 0}</span>{" "}
                available out of{" "}
                <span className="t-data font-semibold">{availability.effectiveStock ?? availability.totalStock}</span>{" "}
                {availability.dateless ? "in stock" : "usable"}
                {availability.dateless && (
                  <span className="font-normal text-muted"> (no dates set — showing stock only)</span>
                )}
              </p>
              {(availability.unavailable ?? 0) > 0 && (
                <p className="text-blue t-micro">
                  {availability.unavailable} of {availability.totalStock} total not usable
                  {" "}({[
                    availability.inMaintenance ? `${availability.inMaintenance} in maintenance` : "",
                    availability.lost ? `${availability.lost} lost` : "",
                  ].filter(Boolean).join(", ")})
                </p>
              )}
              {availability.conflicts && availability.conflicts.length > 0 && (
                <div className="flex items-start gap-2 text-warn">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div>
                    <p className="font-medium">Conflicts:</p>
                    <ul className="list-disc pl-4">
                      {availability.conflicts.map((c) => (
                        <li key={String(c)}>{String(c)}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Pricing */}
        <section className="space-y-4 border-t border-line pt-5">
          <SectionTitle title="Pricing" hint="Rate and discount for this line." />
          <Field label="Unit price ($)" htmlFor="edit-unitPrice">
            <LockedField locked={!!locked} reason={lockReason ?? "Pricing is locked."} exitLabel={onUnlockExit ? "Unlock financials" : undefined} onExit={onUnlockExit}>
              <Input
                id="edit-unitPrice"
                type="number"
                step="0.01"
                min={0}
                placeholder="Enter price"
                {...form.register("unitPrice")}
              />
            </LockedField>
          </Field>
          <Controller
            control={form.control}
            name="discount"
            render={({ field }) => (
              <LockedField locked={!!locked} reason={lockReason ?? "Pricing is locked."} exitLabel={onUnlockExit ? "Unlock financials" : undefined} onExit={onUnlockExit}>
                <DiscountField
                  id="edit-discount"
                  value={field.value == null ? "" : String(field.value)}
                  onValueChange={field.onChange}
                  mode={discountMode}
                  onModeChange={setDiscountMode}
                />
              </LockedField>
            )}
          />
        </section>

        {/* T3 (#1091, docs/designs/tax-model.md §3) — collapsed by default:
            a per-line rate override is the uncommon case, most lines
            inherit the project's rate. */}
        <section className="border-t border-line pt-5">
          <Accordion type="single" collapsible>
            <AccordionItem value="tax-rate" className="border-line">
              <AccordionTrigger>Advanced: tax rate</AccordionTrigger>
              <AccordionContent>
                <div className="pt-1">
                  <Controller
                    control={form.control}
                    name="taxRate"
                    render={({ field }) => (
                      <TaxRateField
                        id="edit-tax-rate"
                        value={field.value == null ? "" : String(field.value)}
                        onValueChange={(v) => field.onChange(v === "" ? undefined : v)}
                      />
                    )}
                  />
                </div>
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </section>

        {xeroLinked && (
          <section className="border-t border-line pt-5">
            <Accordion type="single" collapsible>
              <AccordionItem value="xero-coding" className="border-line">
                <AccordionTrigger>Advanced: Xero coding</AccordionTrigger>
                <AccordionContent>
                  <div className="space-y-4 pt-1">
                    <p className="text-caption text-muted">Overrides the model/kit/category default for this line only.</p>
                    <Controller
                      control={form.control}
                      name="xeroAccountCode"
                      render={({ field }) => (
                        <XeroAccountCodeField value={field.value} onChange={field.onChange} label="Account" placeholder="Inherit default" />
                      )}
                    />
                    <Controller
                      control={form.control}
                      name="xeroTaxType"
                      render={({ field }) => (
                        <XeroTaxTypeField value={field.value} onChange={field.onChange} label="Tax type" placeholder="Use org default" />
                      )}
                    />
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </section>
        )}

        {/* Accessories (#794) — what ships with this line on THIS job. Hidden
            for a kit/accessory child or one already out the door
            (`canEditAccessoryPlan`). */}
        {showAccessories && (
          <section className="space-y-3 border-t border-line pt-5">
            <SectionTitle title="Accessories" hint="What ships with this item on this job." />
            <Button type="button" variant="line" onClick={() => onEditAccessories!(item)}>
              Edit accessories…
            </Button>
          </section>
        )}

        {/* Client documents: what the quote does with this line (the mockup's own section) */}
        <section className="space-y-4 border-t border-line pt-5">
          <SectionTitle title="Client documents" hint="How this line shows on the quote." />
          <OptionalInternalFields
            idPrefix="edit"
            optionalLabel="Optional item (excluded from totals)"
            isOptional={form.watch("isOptional") ?? false}
            internal={internalOn}
            inheritedLabel={inheritedInternal}
            showInternal={showInternal}
            onChange={(next) => {
              form.setValue("isOptional", next.isOptional);
              setInternalOn(next.internal);
            }}
          />
        </section>

        {/* Reporting: where this line's revenue counts (internal only) */}
        {showReporting && (
          <section className="space-y-4 border-t border-line pt-5">
            <SectionTitle title="Reporting" hint="Internal only: nothing on a client document changes." />
            <label className="flex cursor-pointer items-center gap-2.5">
              <Checkbox id="edit-excludeFromRoi" checked={roiExcluded} onCheckedChange={(c) => setRoiExcluded(c === true)} />
              <span className="text-ui-text text-ink-2">Exclude from ROI (its group keeps the revenue)</span>
            </label>
          </section>
        )}

        {/* Placement */}
        {canEditPlacement && (
          <section className="space-y-4 border-t border-line pt-5">
            <SectionTitle title="Placement" hint="Where it lands on the job." />
            <PlacementFields
              categories={categories!}
              categoryId={categoryId}
              groupId={groupId}
              onChange={({ categoryId, groupId }) => {
                setCategoryId(categoryId);
                setGroupId(groupId);
              }}
            />
          </section>
        )}

        {/* Notes */}
        <section className="space-y-4 border-t border-line pt-5">
          <SectionTitle title="Notes" hint="Anything to remember about this line." />
          <Field label="Notes" htmlFor="edit-notes">
            <Textarea id="edit-notes" {...form.register("notes")} rows={2} />
          </Field>
        </section>

        {isOverbooked && (
          <div className="space-y-2 rounded-[var(--r)] border-l-[3px] border-t-out bg-out-soft px-3 py-2.5">
            <p className="flex items-start gap-1.5 text-caption font-medium text-t-out">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {rentalStartDate && rentalEndDate
                  ? `This will overbook ${plural(requestedQty, "unit")} with only ${availableForEdit ?? 0} available across overlapping jobs`
                  : `Only ${availableForEdit ?? 0} in stock — requesting ${requestedQty}`}
              </span>
            </p>
            {availability?.dateless && (
              <p className="t-micro text-t-out/80">
                No dates set — checking stock only (not cross-project conflicts)
              </p>
            )}
            {availability?.conflicts && availability.conflicts.length > 0 && (
              <p className="t-micro text-t-out/80">
                Conflicts with: {availability.conflicts.join(", ")}
              </p>
            )}
            <label className="flex cursor-pointer items-center gap-2 text-caption">
              <Checkbox
                checked={overbookConfirmed}
                onCheckedChange={(c) => setOverbookConfirmed(c === true)}
              />
              <span className="text-t-out">I understand, overbook anyway</span>
            </label>
          </div>
        )}

       </div>
        <SheetFooter>
          <Button type="button" variant="line" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            loading={isPending}
            disabled={isOverbooked && !overbookConfirmed}
          >
            Save
          </Button>
        </SheetFooter>
      </form>
    </>
  );
}
