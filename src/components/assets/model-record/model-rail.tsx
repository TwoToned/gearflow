"use client";

import type { ModelStock } from "@/lib/model-record";
import type { ModelTabKey } from "@/lib/model-record";
import { AccessoriesBlock, ModelBlock, RecentBlock, StockBlock, TechnicalBlock, ValueBlock } from "./model-facts";
import type { ModelDetail } from "./use-model-record";

/**
 * The context rail on every tab but Overview (§9e): Stock (omitted on Assets, where the list is the
 * stock) · Value · Model · Technical · Accessories · Recent. The same blocks Overview composes.
 * Hidden on a phone.
 */
export function ModelRail({ model, stock, tab, onEdit, onChanged }: { model: ModelDetail; stock: ModelStock; tab: ModelTabKey; onEdit?: () => void; onChanged: () => void }) {
  return (
    <aside aria-label="Model facts" className="hidden w-64 shrink-0 space-y-5 lg:block">
      {tab !== "assets" ? <StockBlock stock={stock} /> : null}
      <ValueBlock model={model} onEdit={onEdit} />
      <ModelBlock model={model} />
      <TechnicalBlock model={model} />
      <AccessoriesBlock model={model} onChanged={onChanged} compact />
      <RecentBlock modelId={model.id} limit={3} />
    </aside>
  );
}
