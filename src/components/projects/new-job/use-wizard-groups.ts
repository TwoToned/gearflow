"use client";

import { useCallback } from "react";
import { toast } from "sonner";
import { useGroupTemplates } from "@/hooks/use-group-templates";
import type { GroupAddSource } from "@/components/projects/equipment-add-bar";
import { useGroupTemplateWrites } from "@/hooks/use-group-templates-writes";
import { useProjectGroupWrites } from "@/hooks/use-project-groups-writes";

/**
 * The wizard's `Groups` add, on the draft. A template goes through the SAME `groupTemplatesWrites.applyNative`
 * the Equipment tab's Add group dialog uses (the group and its lines land together, in no category), a typed
 * name through the SAME `projectGroupsWrites.createGroupNative`. A new empty group has an exact Undo (deleting a
 * group nothing has been added to); a template apply has none, so its toast says where to remove it.
 */
export function useWizardGroups(draftId: string | undefined, orgId: string | undefined): GroupAddSource {
  const { data: templates } = useGroupTemplates(orgId);
  const groupWrites = useProjectGroupWrites();
  const templateWrites = useGroupTemplateWrites();

  const add = useCallback(
    async ({ templateId, title }: { templateId?: string; title: string }) => {
      if (!draftId) return void toast.error("Name the job on the first step and its draft starts.");
      try {
        const tpl = templateId ? templates.find((t) => t.id === templateId) : undefined;
        if (tpl) {
          await templateWrites.applyTemplate({
            templateId: tpl.id,
            projectId: draftId,
            categoryId: "",
            title: tpl.name,
            items: tpl.items.map((it) => ({ modelId: it.modelId, kitId: it.kitId, quantity: it.quantity })),
          });
          toast.success(`Added group ${tpl.name} · ${tpl.items.length} item${tpl.items.length === 1 ? "" : "s"} · remove it from the group's ⋯`);
          return;
        }
        const made = await groupWrites.create(draftId, null, title);
        toast.success(`Added group ${title}`, {
          action: { label: "Undo", onClick: () => void groupWrites.remove(made.id).catch((e: unknown) => toast.error(e instanceof Error ? e.message : "Could not undo")) },
        });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not add the group.");
      }
    },
    [draftId, templates, groupWrites, templateWrites],
  );

  return { templates, add };
}
