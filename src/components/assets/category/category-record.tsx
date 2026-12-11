"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { ActivityTimeline } from "@/components/activity/activity-timeline";
import { CategorySheetHost } from "@/components/assets/category/category-sheet-host";
import { useDeleteCategory } from "@/components/assets/category/use-delete-category";
import { Facts, RecordRows, RecordShell, type RecordRow, type RecordTab } from "@/components/people/record-shell";
import { Button } from "@/components/ui/button";
import { CardDetail, CardHeadline, CardLabel, CardStack, RecordCard } from "@/components/ui/record-cards/card";
import { FactCard, FactGrid } from "@/components/ui/record-cards/facts";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useCategories } from "@/hooks/use-categories";
import { categoryLead, categoryStateWord, modelsWithoutRates, subtreeIds, type CategoryCounts } from "@/lib/category-record-facts";
import { categorySheetInitialOf } from "@/lib/category-sheet";
import { buildCategoryRecordActions } from "@/lib/row-actions/category-record";
import { equipmentClassLabels } from "@/lib/status-labels";
import { useCanDo } from "@/lib/use-permissions";
import { api } from "../../../../convex/_generated/api";

/** The category as `categories.detail` returns it (the parts this page reads). */
interface CategoryDetail {
  id: string;
  name: string;
  icon?: string | null;
  description?: string | null;
  tags?: string[] | null;
  parentId?: string | null;
  xeroAccountCode?: string | null;
  defaultEquipmentClass?: string | null;
  defaultTestIntervalMonths?: number | null;
  parent: { id: string; name: string } | null;
  children: { id: string; name: string; icon?: string | null; _count: { models: number; kits: number; children: number } }[];
  kits: { id: string; name: string; assetTag?: string | null; _count?: { serializedItems: number; bulkItems: number } }[];
  models: { id: string; name: string; manufacturer?: string | null; modelNumber?: string | null; dailyRate?: number | null; weeklyRate?: number | null; _count: { assets: number } }[];
  _count: CategoryCounts;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function modelRowOf(m: CategoryDetail["models"][number]): RecordRow {
  const unrated = m.dailyRate == null && m.weeklyRate == null;
  return {
    id: m.id,
    title: m.name,
    href: `/assets/models/${m.id}`,
    meta: [m.manufacturer, m.modelNumber, plural(m._count.assets, "asset")].filter(Boolean),
    status: unrated ? { label: "No rate", intent: "warning" } : undefined,
  };
}

const kitRowOf = (k: CategoryDetail["kits"][number]): RecordRow => ({
  id: k.id, title: k.name, href: `/kits/${k.id}`, meta: [k.assetTag, plural((k._count?.serializedItems ?? 0) + (k._count?.bulkItems ?? 0), "item")].filter(Boolean),
});

const childRowOf = (c: CategoryDetail["children"][number]): RecordRow => ({
  id: c.id, title: `${c.icon ? `${c.icon} ` : ""}${c.name}`, href: `/assets/categories/${c.id}`,
  meta: [plural(c._count.models, "model"), c._count.kits > 0 ? plural(c._count.kits, "kit") : null, c._count.children > 0 ? `${c._count.children} below` : null].filter(Boolean),
});

/** What its own models inherit: the category's default T&T class and interval, in words. */
function testDefaultsText(c: CategoryDetail): string | null {
  const parts = [
    c.defaultEquipmentClass ? (equipmentClassLabels[c.defaultEquipmentClass] ?? c.defaultEquipmentClass) : null,
    c.defaultTestIntervalMonths ? `every ${plural(c.defaultTestIntervalMonths, "month")}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/**
 * Overview on the record-card kit (record cards, 2026-12-11): the lead card says what the header's state word means
 * (`categoryLead`: `2 models without rates`, `Every model has a rate`, `Empty`) and the description; the fact cards add only what the header can't
 * (subcategories, the parent as a link, tags, the T&T default its models inherit). An unset fact is absent, never
 * `Top level` or `None set`.
 */
function Overview({ c, unrated }: { c: CategoryDetail; unrated: number }) {
  const lead = categoryLead(c._count, unrated);
  const facts = [
    { label: "Subcategories", value: c._count.children ? <span className="t-mono">{c._count.children}</span> : null },
    { label: "Parent", value: c.parent ? <Link className="hover:underline" href={`/assets/categories/${c.parent.id}`}>{c.parent.name}</Link> : null },
    { label: "Tags", value: c.tags?.length ? c.tags.join(", ") : null },
    { label: "Test & tag default", value: testDefaultsText(c) },
  ].filter((f) => f.value != null);
  return (
    <CardStack className="max-w-[1080px]">
      <RecordCard tone="lead" aria-label="Category">
        <CardLabel>Now</CardLabel>
        <CardHeadline tone={lead.warn ? "text-warn" : undefined}>{lead.text}</CardHeadline>
        {c.description ? <CardDetail>{c.description}</CardDetail> : null}
      </RecordCard>
      {facts.length ? (
        <FactGrid columns={Math.min(facts.length, 4) as 1 | 2 | 3 | 4} label="Facts">
          {facts.map((f) => <FactCard key={f.label} label={f.label} value={f.value} />)}
        </FactGrid>
      ) : null}
    </CardStack>
  );
}

/** Retire-free Delete (the shared `useDeleteCategory`), then leave for the parent. */
function useDeleteThisCategory(c: CategoryDetail | null | undefined) {
  const router = useRouter();
  const del = useDeleteCategory();
  return async () => {
    if (!c) return;
    await del(c, () => router.push(c.parent ? `/assets/categories/${c.parent.id}` : "/assets/categories"));
  };
}

/** The Models tab: the rows plus the two quiet verbs (`Including subcategories`, `Add model`). */
function ModelsPanel({ c, includeSub, setIncludeSub, canUpdate }: { c: CategoryDetail; includeSub: boolean; setIncludeSub: (v: boolean) => void; canUpdate: boolean }) {
  return (
    <div>
      <div className="mb-2 flex items-center gap-3">
        <Button variant="ghost" size="sm" className="text-muted" aria-pressed={includeSub} onClick={() => setIncludeSub(!includeSub)}>
          {includeSub ? "Including subcategories ✕" : "Including subcategories"}
        </Button>
        {canUpdate ? <Button variant="ghost" size="sm" className="text-muted" asChild><Link href="/assets/models/new">Add model</Link></Button> : null}
      </div>
      <RecordRows noun="model" empty={includeSub ? "No models in this category or below it." : "No models in this category."} rows={c.models.map(modelRowOf)} />
    </div>
  );
}

/** Edit (the sheet through `?edit=1`, keeping the tab) and the menu, each present only when the caller may. */
function useHeaderActions(c: CategoryDetail) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const canUpdate = useCanDo("model", "update");
  const canDelete = useCanDo("model", "delete");
  const remove = useDeleteThisCategory(c);
  const edit = () => {
    const q = new URLSearchParams(params.toString());
    q.set("edit", "1");
    router.push(`${pathname}?${q.toString()}`);
  };
  return {
    canUpdate,
    edit: canUpdate ? edit : undefined,
    menu: buildCategoryRecordActions({ name: c.name, counts: c._count, parentName: c.parent?.name ?? null, onDelete: canDelete ? () => void remove() : undefined }),
  };
}

function RecordBody({ c, includeSub, setIncludeSub, orgId }: { c: CategoryDetail; includeSub: boolean; setIncludeSub: (v: boolean) => void; orgId: string | undefined }) {
  const allCategories = useCategories(orgId) ?? [];
  const act = useHeaderActions(c);
  const unrated = modelsWithoutRates(c.models);
  const word = categoryStateWord(c._count, unrated);
  const tabs: RecordTab[] = [
    { value: "overview", label: "Overview", panel: <Overview c={c} unrated={unrated} /> },
    { value: "models", label: "Models", count: c.models.length, panel: <ModelsPanel c={c} includeSub={includeSub} setIncludeSub={setIncludeSub} canUpdate={act.canUpdate} /> },
    { value: "kits", label: "Kits", count: c.kits.length, panel: <RecordRows noun="kit" empty="No kits in this category." rows={c.kits.map(kitRowOf)} /> },
    { value: "subcategories", label: "Subcategories", count: c.children.length, panel: <RecordRows noun="subcategory" empty="No subcategories." rows={c.children.map(childRowOf)} /> },
    { value: "history", label: "History", panel: <ActivityTimeline entityType="category" entityId={c.id} limit={25} /> },
  ];
  return (
    <>
      <RecordShell
        title={`${c.icon ? `${c.icon} ` : ""}${c.name}`}
        status={{ label: word.label, intent: word.intent, outline: word.outline }}
        meta={[c.parent?.name, plural(c._count.models, "model"), c._count.kits > 0 ? plural(c._count.kits, "kit") : null].filter((w): w is string => !!w)}
        onEdit={act.edit}
        menu={act.menu}
        tabs={tabs}
        rail={<Facts title="At a glance" facts={[{ label: "Test & tag", value: testDefaultsText(c) }]} />}
      />
      <CategorySheetHost category={categorySheetInitialOf(c)} excludedParentIds={subtreeIds(allCategories, c.id)} />
    </>
  );
}

/**
 * The gear Category record (UX Phase 14, 14b-5, section 9n): header word (`2 models without rates`, `12 models`, `Empty`),
 * Overview, Models (with `Including subcategories`), Kits, Subcategories and History, with Edit the real sheet and Delete in
 * the menu (models and kits to Uncategorised, subcategories up, an exact Undo). The category's default Test & tag class and
 * interval are inherited by its OWN models (D77).
 */
export function CategoryRecord({ id, orgId }: { id: string; orgId: string | undefined }) {
  const [includeSub, setIncludeSub] = React.useState(false);
  const live = useAuthedQuery(api.categories.detail, orgId ? { orgId, id, includeSubcategories: includeSub || undefined } : "skip") as CategoryDetail | undefined;
  // Keep the last answer while a toggle re-keys the subscription, so the record does not blank.
  const last = React.useRef<CategoryDetail | undefined>(undefined);
  if (live) last.current = live;
  const c = live ?? (last.current?.id === id ? last.current : undefined);
  if (!c) return null; // the page owns loading and not-found
  return <RecordBody c={c} includeSub={includeSub} setIncludeSub={setIncludeSub} orgId={orgId} />;
}
