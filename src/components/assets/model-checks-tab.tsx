"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { useCheckItemWrites } from "@/hooks/use-check-item-writes";
import { useModelCheckItems } from "@/hooks/use-check-item-assignments";
import { useActiveOrganization } from "@/lib/auth-client";
import { useCanDo } from "@/lib/use-permissions";
import { plural } from "@/lib/list-write-toast";
import { cn } from "@/lib/utils";
import { CheckListSection, type CheckLike } from "@/components/assets/check-list-section";
import { useModelFailures } from "@/components/assets/model-record/use-model-record";

/**
 * The model's Checks (§9e): the shared checklist (`CheckListSection`, the kit's Checks tab uses the same one) and
 * `Failure rates` as thin bars with a `high` flag from 25%.
 */
export function ModelChecksTab({ modelId }: { modelId: string }) {
  const { data: org } = useActiveOrganization();
  const orgId = org?.id;
  const canEdit = useCanDo("checkItem", "update");
  const assigned = useModelCheckItems(orgId, modelId);
  const writes = useCheckItemWrites();
  const items = assigned === undefined ? undefined : assigned.map((a) => a.checkItem as CheckLike | null).filter((c): c is CheckLike => !!c);

  return (
    <div className="space-y-8">
      <CheckListSection
        owner="model"
        items={items}
        canEdit={canEdit}
        ops={{
          add: (id) => writes.addCheckItemToModel(modelId, id),
          remove: (id) => writes.removeCheckItemFromModel(modelId, id),
          reorder: (ids) => writes.reorderModelCheckItems(modelId, ids),
        }}
      />
      <FailureRates orgId={orgId} modelId={modelId} />
    </div>
  );
}

/** `Failure rates`: a thin bar per check with a `high` flag from 25%. */
function FailureRates({ orgId, modelId }: { orgId: string | undefined; modelId: string }) {
  const { failures, isLoading } = useModelFailures(orgId, modelId);
  return (
    <section aria-label="Failure rates">
      <div className="mb-1 flex items-baseline gap-3 border-b border-line pb-1">
        <h3 className="text-card-title font-bold text-ink">Failure rates</h3>
        {failures.length ? <span className="text-muted">{plural(failures.length, "check")} with data</span> : null}
      </div>
      {isLoading ? <Skeleton className="mt-2 h-16 w-full" /> : <FailureList failures={failures} />}
    </section>
  );
}

function FailureList({ failures }: { failures: ReturnType<typeof useModelFailures>["failures"] }) {
  if (failures.length === 0) return <p className="py-4 text-table-cell text-muted">No check data yet. Failure rates appear after checks are run on units of this model.</p>;
  return (
    <ul>
      {failures.map((f) => (
        <li key={f.id} className="py-2.5">
          <div className="flex items-baseline gap-3">
            <span className="min-w-0 flex-1 truncate text-table-cell font-medium text-ink">{f.label}</span>
            {f.pct >= 25 ? <span className="text-caption text-t-out">● high</span> : null}
            <span className="t-mono text-caption text-muted">{f.pct}% · {f.failed} of {f.of}</span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-line-2" aria-hidden="true">
            <div className={cn("h-full rounded-full", f.pct >= 25 ? "bg-red" : "bg-ink-2")} style={{ width: `${Math.max(f.pct, 2)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
