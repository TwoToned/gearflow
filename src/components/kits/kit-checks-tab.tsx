"use client";

import { useCheckItemWrites } from "@/hooks/use-check-item-writes";
import { useKitCheckItems } from "@/hooks/use-check-item-assignments";
import { useActiveOrganization } from "@/lib/auth-client";
import { useCanDo } from "@/lib/use-permissions";
import { CardDetail, CardTextLink, CardTitle, RecordCard } from "@/components/ui/record-cards/card";
import { CheckListSection, type CheckLike } from "@/components/assets/check-list-section";

interface KitChecksTabProps {
  kitId: string;
  checkMode: string;
}

/**
 * The kit's Checks tab. In Kit level mode it is the SAME checklist as a model's (`CheckListSection`: numbered rows,
 * ⋯ with Move up / Move down / Remove…, a quiet `+ Add check`). In Per item mode the kit has no checklist of its own,
 * so the tab says so in one card and points at the models.
 */
export function KitChecksTab({ kitId, checkMode }: KitChecksTabProps) {
  const { data: activeOrg } = useActiveOrganization();
  const canEdit = useCanDo("checkItem", "update");
  const assigned = useKitCheckItems(activeOrg?.id, kitId);
  const writes = useCheckItemWrites();

  if (checkMode === "PER_ITEM") {
    return (
      <RecordCard tone="inset">
        <CardTitle>Checks run per item</CardTitle>
        <CardDetail className="mt-1">
          Each item in this kit runs its own model&apos;s checks during prep and return. To check the kit as one, set
          its check mode to Kit level in Edit.
        </CardDetail>
        <CardTextLink href="/assets/models" className="mt-2 inline-block">Models ›</CardTextLink>
      </RecordCard>
    );
  }

  const items = assigned === undefined
    ? undefined
    : (assigned as { checkItem?: unknown }[]).map((a) => a.checkItem as CheckLike | null).filter((c): c is CheckLike => !!c);

  return (
    <CheckListSection
      owner="kit"
      items={items}
      canEdit={canEdit}
      ops={{
        add: (id) => writes.addCheckItemToKit(kitId, id),
        remove: (id) => writes.removeCheckItemFromKit(kitId, id),
        reorder: (ids) => writes.reorderKitCheckItems(kitId, ids),
      }}
    />
  );
}
