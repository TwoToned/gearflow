"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import { announceListWrite } from "@/lib/list-write-toast";
import { modelSchema, type ModelFormValues } from "@/lib/validations/model";
import { useActiveOrganization } from "@/lib/auth-client";
import { useModelWrites } from "@/hooks/use-model-writes";
import { useTestProfiles } from "@/hooks/use-test-profiles";
import { useCategoriesWithParent } from "@/hooks/use-categories";
import { useOrgTags } from "@/hooks/use-org-tags";
import { useXeroLinked } from "@/hooks/use-xero-linked";
import { useActiveMilestoneKey } from "@/hooks/use-activation-milestones";
import { FormSheet } from "@/components/ui/form-sheet";
import { SheetMore } from "@/components/ui/sheet-parts";
import { QuickCreateCategory } from "./quick-create-category";
import { ModelComplianceFields, ModelIdentityFields, ModelMoreFields, ModelPricingFields, ModelXeroFields, type ProfileOption } from "./model-sheet-fields";

/**
 * `ModelSheet` (UX Phase 12, D62/D63): the ONE create and edit surface for equipment
 * models, on `FormSheet`. It replaces `model-form` and the `/assets/models/new` and
 * `[id]/edit` pages (which redirect to `ModelSheetHost`). Edit opens with every stored
 * field (`modelToFormValues`), so saving never clears rates the form did not show.
 */
const CREATE_DEFAULTS: ModelFormValues = {
  name: "", manufacturer: "", modelNumber: "", sku: "", categoryId: "", description: "",
  assetType: "SERIALIZED", requiresTestAndTag: false, isActive: true, images: [], manuals: [],
};

interface ModelSheetProps {
  /** `duplicate` is create mode over a source model: its values pre-filled, its accessories and checks copied. */
  mode: "create" | "edit" | "duplicate";
  /** Edit and duplicate: the record's values (duplicate: already blanked of what a copy does not carry). Create: omit. */
  values?: ModelFormValues & { id: string };
  /** Duplicate: the model being copied. */
  sourceId?: string;
  /** Edit only: live stock under the model, which locks the asset type directions that would orphan it. */
  stock?: { assets: number; bulk: number };
  onClose: () => void;
  onSaved?: (r: { id: string }) => void;
}

/** The ONE save: update or create, the toast (with the first-model hand-off), then close. */
function useModelSheetSave({ form, editId, sourceId, orgId, onClose, onSaved }: {
  form: UseFormReturn<ModelFormValues>; editId?: string; sourceId?: string; orgId?: string; onClose: () => void; onSaved?: (r: { id: string }) => void;
}) {
  const router = useRouter();
  const writes = useModelWrites();
  // The one creation that completes the org's active "model" milestone gets the hand-off.
  const isModelMilestone = useActiveMilestoneKey(orgId) === "model";
  const [saving, setSaving] = useState(false);

  /** Duplicate: ONE write (model + accessory plan + checks); its toast's Undo is the exact reverse, from the write's own audit row. */
  const saveCopy = async (from: string, data: ModelFormValues) => {
    const r = await writes.duplicateFrom(from, data);
    announceListWrite({
      title: `Created ${r.name} (accessories and checks copied; units, photos and documents stay with the original)`,
      undoneTitle: `Removed ${r.name}`,
      performUndo: async () => {
        await writes.undoDuplicate(r.id, r.auditId);
        router.push(`/assets/models/${from}`);
      },
    });
    onClose();
    onSaved?.(r);
  };

  const submit = form.handleSubmit(async (data) => {
    setSaving(true);
    try {
      if (sourceId) return await saveCopy(sourceId, data);
      const r = editId ? await writes.update(editId, data) : await writes.create(data);
      const handOff = !editId && isModelMilestone ? { action: { label: "Add an asset", onClick: () => router.push(`/assets/registry/new?modelId=${r.id}`) } } : undefined;
      toast.success(editId ? "Model updated" : "Model created", handOff);
      onClose();
      onSaved?.(r);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the model");
    } finally {
      setSaving(false);
    }
  });
  return { saving, submit };
}

export function ModelSheet({ mode, values, sourceId, stock, onClose, onSaved }: ModelSheetProps) {
  const editing = mode === "edit";
  const duplicating = mode === "duplicate";
  const orgId = useActiveOrganization().data?.id;
  const categories = useCategoriesWithParent(orgId) ?? [];
  const orgTags = useOrgTags(orgId);
  const xeroLinked = useXeroLinked();
  const profiles = ((useTestProfiles(orgId) ?? []) as unknown as (ProfileOption & { isActive?: boolean })[]).filter((p) => p.isActive);
  const form = useForm<ModelFormValues>({ resolver: zodResolver(modelSchema), mode: "onTouched", defaultValues: values ?? CREATE_DEFAULTS });
  const [newCategory, setNewCategory] = useState(false);
  const { saving, submit } = useModelSheetSave({ form, editId: editing ? values?.id : undefined, sourceId: duplicating ? sourceId : undefined, orgId, onClose, onSaved });

  return (
    <>
      <FormSheet
        open
        onOpenChange={(o) => !o && onClose()}
        title={editing ? `Edit ${values?.name || "model"}` : duplicating ? "Duplicate model" : "New model"}
        description={
          editing ? undefined : duplicating
            ? "Copies rates, specifications, the accessory plan and checks. Assets, photos and documents stay with the original."
            : "The spec sheet, not a physical unit. The gear hangs off it later."
        }
        primaryLabel={editing ? "Save" : "Create model"}
        onSubmit={submit}
        submitting={saving}
        dirty={form.formState.isDirty}
      >
        <div className="space-y-6">
          <ModelIdentityFields form={form} categories={categories} onNewCategory={() => setNewCategory(true)} lock={{ bulk: stock?.assets ?? 0, serialised: stock?.bulk ?? 0 }} />
          <ModelPricingFields form={form} />
          {xeroLinked ? <ModelXeroFields form={form} /> : null}
          <ModelComplianceFields form={form} profiles={profiles} categories={categories} />
          <SheetMore defaultOpen={editing} label="More details"><ModelMoreFields form={form} orgTags={orgTags} editing={editing} /></SheetMore>
        </div>
      </FormSheet>
      <QuickCreateCategory open={newCategory} onOpenChange={setNewCategory} onCreated={(id) => form.setValue("categoryId", id, { shouldDirty: true })} />
    </>
  );
}
