"use client";

import * as React from "react";
import { useConvex } from "convex/react";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { AddBar, AddBarCommand, type AddBarResult } from "@/components/ui/add-bar";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { PinnedAboveBottomNav } from "@/components/ui/bulk-bar";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLineItemWrites } from "@/hooks/use-line-item-writes";
import { lineItemSchema } from "@/lib/validations/line-item";
import { INTERNAL_LABEL } from "@/lib/vocabulary";
import { api } from "../../../convex/_generated/api";
import type { GroupTemplateView } from "@/hooks/use-group-templates";
import type { UnifiedAddKind } from "./unified-add-dialog";
import { isShortcutSuppressed } from "./use-row-shortcuts";
import { eventKey } from "@/lib/keyboard-event-key";

/**
 * The Equipment toolbar's `+ Add` (spec §7.3): a primary button (and `A`) that opens
 * the search-first add popover, a bottom sheet on a phone, which also gets the sticky
 * red `+ Add line` bar while nothing is ticked (the BulkBar takes that dock over).
 * Enter adds a gear or kit line through the SAME `lineItemWrites.add` / `addKit` the
 * add dialogs use, with a blank price so the server auto-prices under its own guard
 * (a model with no rate stays unpriced, never $0). A second Enter on the same result,
 * and the Sub-hire / Custom / Sale kinds, open the existing add dialog. It owns no
 * data: the dialog opener and `invalidate` are the tab's.
 */

const ADD_KINDS = [
  { key: "gear", label: "Gear" },
  { key: "kit", label: "Kits" },
  { key: "sub-hire", label: "Sub-hire" },
  { key: "custom", label: "Custom" },
  { key: "sale", label: "Sale" },
];

/** The `Groups` kind (the wizard's What step): the org's saved group templates, or a typed name as a new empty group. */
export interface GroupAddSource {
  templates: GroupTemplateView[];
  add: (pick: { templateId?: string; title: string }) => Promise<void>;
}

const GROUP_NEW = "group-new:";

/** Group results for a query: templates whose name matches (all of them when empty), then a typed name as a new group. */
function groupResults(source: GroupAddSource, query: string, only: boolean): AddBarResult[] {
  const q = query.trim().toLowerCase();
  const hits = source.templates.filter((t) => !q || t.name.toLowerCase().includes(q)).slice(0, only ? 8 : 3);
  const out: AddBarResult[] = hits.map((t) => ({
    id: `group:${t.id}`,
    kind: "group",
    title: t.name,
    subtitle: "Group",
    detail: `group of ${t.items.length}${t.items.length ? ` · ${t.items.map((i) => i.model?.name ?? i.kit?.name ?? "item").slice(0, 3).join(", ")}` : ""}`,
  }));
  if (only && query.trim()) out.push({ id: `${GROUP_NEW}${query.trim()}`, kind: "group", title: `Add "${query.trim()}" as a new group`, detail: "Empty: add gear to it after" });
  return out;
}

/** The catalog search, plus the group templates under `Groups` (alone) or after a typed query (with no kind picked). */
async function searchWithGroups(
  groups: GroupAddSource | undefined, query: string, kind: string | null, catalog: (query: string, kind: string | null) => Promise<AddBarResult[]>,
): Promise<AddBarResult[]> {
  if (kind === "group") return groups ? groupResults(groups, query, true) : [];
  const base = await catalog(query, kind);
  return groups && !kind && query.trim() ? [...base, ...groupResults(groups, query, false)] : base;
}

/** A picked group result: a template applies, a typed name creates an empty group. */
function addGroupResult(groups: GroupAddSource | undefined, r: AddBarResult): void {
  const fresh = r.id.startsWith(GROUP_NEW);
  void groups?.add(fresh ? { title: r.id.slice(GROUP_NEW.length) } : { templateId: r.id.slice("group:".length), title: r.title });
}

/**
 * The `Text line` kind (FEATUREDOCS/10 "Text lines"): the typed words become a text line in the bar's target (`to
 * <category>`, else uncategorised) straight away, through the tab's one add closure (exact Undo in its toast). Offered
 * only when the surface passes that closure; with no chip picked, free text offers it after the custom / sub-hire forms.
 */
const TEXT_KIND = { key: "text", label: "Text line" };
const TEXT_PREFIX = "text:";

function textOffer(query: string): AddBarResult {
  return { id: `${TEXT_PREFIX}${query}`, kind: "text", title: `Add "${query}" as a text line`, detail: "Words on the quote, never priced" };
}

/** The Templates chip: lists the org's saved group templates the moment it is chosen (`browse`), no query needed. */
const TEMPLATE_KIND = { key: "template", label: "Templates", browse: true };

/** A saved group template as the popover offers it (`groupTemplates`, applied through the existing `applyNative`). */
interface AddTemplate {
  id: string;
  name: string;
  /** `Beta 52A ×1, SM57 ×3`: its members, as words. */
  members: string;
  itemCount: number;
}

function templateResults(templates: readonly AddTemplate[] | undefined, query: string): AddBarResult[] {
  const q = query.trim().toLowerCase();
  return (templates ?? [])
    .filter((t) => !q || t.name.toLowerCase().includes(q))
    .slice(0, 8)
    .map((t) => ({ id: t.id, kind: "template", title: t.name, subtitle: `group of ${t.itemCount}${t.members ? ` · ${t.members}` : ""}`, detail: "Template" }));
}

/** A chip whose results need no catalogue read: a dialog kind's one "Add … as a …" offer, or the saved templates. */
function earlyResults(kind: string | null, query: string, templates: readonly AddTemplate[] | undefined): AddBarResult[] | null {
  if (kind === TEXT_KIND.key) return [textOffer(query)];
  if (kind && DIALOG_KINDS[kind]) {
    return [{ id: `dialog:${kind}`, kind, title: `Add "${query}" as a ${DIALOG_NOUN[kind]}`, detail: "Opens the form" }];
  }
  return kind === "template" ? templateResults(templates, query) : null;
}

/** What adding a result that is not a catalogue line does: open its form, or apply the template. */
function specialAdd(
  r: AddBarResult,
  h: { dialog: (kind: UnifiedAddKind) => void; template: (r: AddBarResult) => Promise<void>; text: (words: string) => Promise<void> },
): (() => void | Promise<void>) | null {
  if (r.kind === "template") return () => h.template(r);
  if (r.kind === TEXT_KIND.key) return () => h.text(r.id.slice(TEXT_PREFIX.length));
  return DIALOG_KINDS[r.kind] ? () => h.dialog(dialogKindFor(r)) : null;
}

/** A second Enter on a result opens its form; a template and a text line have none, so it does nothing. */
function openEditorFor(r: AddBarResult, open: (kind: UnifiedAddKind, modelId?: string) => void): void {
  if (r.kind !== "template" && r.kind !== TEXT_KIND.key) open(dialogKindFor(r), r.kind === "gear" ? r.id : undefined);
}

/** The popover's kind chips: `Text line` with a way to add one, `Templates` only with saved templates and a way to apply one. */
function kindsFor(templates: readonly AddTemplate[] | undefined, onApply: unknown, onAddText?: unknown) {
  const base = onAddText ? [...ADD_KINDS, TEXT_KIND] : ADD_KINDS;
  return templates?.length && onApply ? [...base, TEMPLATE_KIND] : base;
}

const DIALOG_KINDS: Record<string, UnifiedAddKind> = { "sub-hire": "sub-hire", custom: "custom", sale: "sale" };
const DIALOG_NOUN: Record<string, string> = { "sub-hire": "sub-hire item", custom: "custom item", sale: "sale item" };

/** The dialog kind for a result (`gear` is the dialog's `own-stock`). */
function dialogKindFor(result: AddBarResult): UnifiedAddKind {
  if (result.kind === "gear") return "own-stock";
  return (DIALOG_KINDS[result.kind] ?? result.kind) as UnifiedAddKind;
}

interface ModelHit {
  id: string;
  name: string;
  manufacturer?: string;
  isActive?: boolean;
  dailyRate?: number;
}
interface KitHit {
  id: string;
  name: string;
  assetTag: string;
}

/** `already ×4 here → ×5`: the quantity the server's merge would produce. */
export function alreadyHereHint(existingQty: number | undefined): string | undefined {
  return existingQty && existingQty > 0 ? `already ×${existingQty} here → ×${existingQty + 1}` : undefined;
}

/** `3 of 10 free` for the job's dates (`equipmentAddAvailability.forModels`, the add write's own availability core). */
export function freeWords(a: { free: number; total: number; dated: boolean } | undefined): string | undefined {
  if (!a) return undefined;
  return a.free === 0 ? `none free of ${a.total}${a.dated ? "" : " (no dates yet)"}` : `${a.free} of ${a.total} free${a.dated ? "" : " (no dates yet)"}`;
}

type Free = { free: number; total: number; dated: boolean };

function modelResults(models: ModelHit[], existing: ReadonlyMap<string, number> | undefined, labels: Map<string, string>, free?: ReadonlyMap<string, Free>): AddBarResult[] {
  return models
    .filter((m) => m.isActive === true)
    .slice(0, 8)
    .map((m) => {
      labels.set(m.id, m.name);
      const rate = m.dailyRate != null ? `$${m.dailyRate}/day` : undefined;
      const detail = [freeWords(free?.get(m.id)), rate, alreadyHereHint(existing?.get(m.id))].filter(Boolean).join(" · ");
      return { id: m.id, kind: "gear", title: m.name, subtitle: m.manufacturer, detail: detail || undefined };
    });
}

/** Free counts for the first 8 hits; a failed read only drops the words (an advisory read never blocks adding). */
async function freeFor(convex: ReturnType<typeof useConvex>, orgId: string, projectId: string, hits: ModelHit[]): Promise<Map<string, Free>> {
  const ids = hits.filter((m) => m.isActive === true).slice(0, 8).map((m) => m.id);
  if (ids.length === 0) return new Map();
  try {
    const rows = await convex.query(api.equipmentAddAvailability.forModels, { orgId, projectId, modelIds: ids });
    return new Map(rows.map((r) => [r.modelId, { free: r.free, total: r.total, dated: r.dated }]));
  } catch {
    return new Map();
  }
}

/** An asset tag typed in the search resolves to its model and serial (`LX-0412 -> Y8 · serial 7731`); adding it adds the model. */
async function tagResults(convex: ReturnType<typeof useConvex>, orgId: string, query: string, labels: Map<string, string>): Promise<AddBarResult[]> {
  if (!/^[A-Za-z0-9][A-Za-z0-9\-_.]{1,40}$/.test(query.trim())) return [];
  try {
    const hit = await convex.query(api.equipmentAddAvailability.resolveAssetTag, { orgId, tag: query });
    if (!hit?.modelId) return [];
    labels.set(hit.modelId, hit.modelName);
    return [{ id: hit.modelId, kind: "gear", title: hit.modelName, subtitle: `${hit.assetTag}${hit.serialNumber ? ` · serial ${hit.serialNumber}` : ""}`, detail: "Tag match" }];
  } catch {
    return [];
  }
}

function kitResults(kits: KitHit[], labels: Map<string, string>): AddBarResult[] {
  return kits.slice(0, 5).map((k) => {
    labels.set(k.id, `${k.assetTag} - ${k.name}`);
    return { id: k.id, kind: "kit", title: k.name, subtitle: k.assetTag, detail: "Kit" };
  });
}

function freeTextOffers(query: string): AddBarResult[] {
  return [
    { id: "dialog:custom", kind: "custom", title: `Add "${query}" as a custom line`, detail: "Opens the form" },
    { id: "dialog:sub-hire", kind: "sub-hire", title: `Sub-hire "${query}"`, detail: "Opens the form" },
  ];
}

/** The add toast: a merge says so (and has no Undo: it would delete the line it merged into); a fresh line gets Undo and feeds `Just added`. */
function announceAdded(
  title: string,
  res: { id: string; merged?: boolean },
  h: { remove: (id: string) => Promise<unknown>; invalidate: () => void; onAdded?: (entry: JustAdded) => void },
): void {
  const merged = !!res.merged;
  if (!merged) h.onAdded?.({ lineId: res.id, title });
  toast.success(merged ? `${title}: combined with an existing line` : `Added ${title}`, {
    action: merged
      ? undefined
      : {
          label: "Undo",
          onClick: () => void h.remove(res.id).then(h.invalidate).catch((e: unknown) => toast.error(e instanceof Error ? e.message : "Could not undo")),
        },
  });
}

function useEquipmentAdd({
  projectId,
  orgId,
  versionId,
  existingQtyByModel,
  invalidate,
  onOpenDialog,
  groups,
  onDialogOpened,
  categoryId,
  internal,
  onAdded,
  templates,
  onApplyTemplate,
  onAddText,
}: {
  projectId: string;
  orgId?: string;
  versionId?: string;
  /** Quantity of each model already on the job (for the combine hint). */
  existingQtyByModel?: ReadonlyMap<string, number>;
  invalidate: () => void;
  onOpenDialog: (kind: UnifiedAddKind, modelId?: string) => void;
  /** Present on the wizard: adds the Groups kind. */
  groups?: GroupAddSource;
  onDialogOpened?: () => void;
  /** `to <category>`: where a new line lands (absent = the server's default placement). */
  categoryId?: string;
  /** The popover's Internal toggle (component state only): every gear / kit line this bar writes is Internal. */
  internal?: boolean;
  /** A fresh line was written (a merge is not reported): feeds the `Just added` strip. */
  onAdded?: (entry: JustAdded) => void;
  /** Saved group templates + the tab's one apply closure (absent = no Templates chip). */
  templates?: readonly AddTemplate[];
  onApplyTemplate?: (templateId: string, title: string, categoryId?: string) => Promise<void>;
  /** The tab's one text line add (its toast carries the exact Undo); absent = no `Text line` kind. */
  onAddText?: (text: string, target: { categoryId?: string }) => Promise<unknown>;
}) {
  const convex = useConvex();
  const writes = useLineItemWrites();
  const labels = React.useRef(new Map<string, string>());

  const catalogSearch = React.useCallback(
    async (query: string, kind: string | null): Promise<AddBarResult[]> => {
      const early = earlyResults(kind, query, templates);
      if (early) return early;
      if (!orgId) return [];
      const hits = kind === "kit" ? [] : ((await convex.query(api.search.models, { orgId, query })) as ModelHit[]);
      const free = await freeFor(convex, orgId, projectId, hits);
      const tagged = kind === "kit" || kind === "custom" ? [] : await tagResults(convex, orgId, query, labels.current);
      const models = [...tagged, ...modelResults(hits, existingQtyByModel, labels.current, free).filter((r) => !tagged.some((t) => t.id === r.id))];
      const kits = kind === "gear" ? [] : kitResults((await convex.query(api.search.kits, { orgId, query })) as KitHit[], labels.current);
      // No chip chosen: saved templates match too, and free text also offers the kinds that are not in the catalogue.
      const offers = kind === null ? [...templateResults(templates, query), ...freeTextOffers(query), ...(onAddText ? [textOffer(query)] : [])] : [];
      return [...models, ...kits, ...offers];
    },
    [convex, orgId, projectId, existingQtyByModel, templates, onAddText],
  );

  const openDialog = React.useCallback(
    (kind: UnifiedAddKind, modelId?: string) => {
      if (modelId === undefined) onOpenDialog(kind);
      else onOpenDialog(kind, modelId);
      onDialogOpened?.();
    },
    [onOpenDialog, onDialogOpened],
  );

  /** A template lands as ONE group with its members (the existing `applyNative`). That write has no exact reverse: delete the group. */
  const applyTemplate = React.useCallback(
    async (r: AddBarResult) => {
      if (!onApplyTemplate) return;
      try {
        await onApplyTemplate(r.id, r.title, categoryId);
        invalidate();
        toast.success(`Added the "${r.title}" group · delete the group to remove it`);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not add the template");
      }
    },
    [onApplyTemplate, invalidate, categoryId],
  );
  const search = React.useCallback(
    (query: string, kind: string | null) => searchWithGroups(groups, query, kind, catalogSearch),
    [groups, catalogSearch],
  );

  const addText = React.useCallback(
    async (words: string) => {
      if (onAddText) await onAddText(words, { categoryId });
    },
    [onAddText, categoryId],
  );

  const catalogAdd = React.useCallback(
    async (r: AddBarResult) => {
      const special = specialAdd(r, { dialog: openDialog, template: applyTemplate, text: addText });
      if (special) return special();
      if (!writes.enabled) return void toast.error("Not ready, try again in a moment.");
      try {
        // Blank price: the server auto-prices (and leaves a rate-less model unpriced).
        const res =
          r.kind === "kit"
            ? await writes.addKit(projectId, r.id, { pricingMode: "KIT_PRICE", kitLabel: labels.current.get(r.id) ?? r.title, versionId, categoryId, internal: internal || undefined })
            : await writes.add(
                projectId,
                lineItemSchema.parse({ type: "EQUIPMENT", modelId: r.id, description: r.title, quantity: 1, categoryId, internal: internal || undefined }),
                { allowOverbook: false, forceSeparate: false, includeAccessories: true, versionId },
              );
        invalidate();
        announceAdded(r.title, res, { remove: writes.remove, invalidate, onAdded });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not add. Press Enter again to open the form.");
      }
    },
    [writes, projectId, versionId, invalidate, openDialog, categoryId, internal, onAdded, applyTemplate, addText],
  );
  const add = React.useCallback((r: AddBarResult) => (r.kind === "group" ? addGroupResult(groups, r) : catalogAdd(r)), [groups, catalogAdd]);

  const removeAdded = React.useCallback(
    (lineId: string) => writes.remove(lineId).then(invalidate).catch((e: unknown) => toast.error(e instanceof Error ? e.message : "Could not remove")),
    [writes, invalidate],
  );

  return { search, add, openDialog, removeAdded };
}

/** A line the popover just wrote (never a merge into an existing one). */
export interface JustAdded {
  lineId: string;
  title: string;
}

/** The popover's last four additions, newest first; the pure part of the `Just added` strip. */
export function pushJustAdded(list: JustAdded[], entry: JustAdded): JustAdded[] {
  return [entry, ...list.filter((e) => e.lineId !== entry.lineId)].slice(0, 4);
}

interface AddTarget {
  id: string;
  label: string;
}

function JustAddedStrip({ items, onRemove }: { items: JustAdded[]; onRemove: (lineId: string) => void }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-2 border-t border-line pt-2" aria-label="Just added">
      <div className="mb-1 text-overline text-muted">Just added</div>
      <ul className="space-y-1">
        {items.map((e) => (
          <li key={e.lineId} className="flex items-center gap-2 text-table-cell text-ink-2">
            <span className="min-w-0 flex-1 truncate">{e.title}</span>
            <button type="button" className="text-caption text-muted hover:text-ink" onClick={() => onRemove(e.lineId)} aria-label={`Remove ${e.title}`}>
              Remove
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TargetPicker({ targets, value, onChange }: { targets: AddTarget[]; value: string; onChange: (id: string) => void }) {
  if (targets.length === 0) return null;
  return (
    <label className="mb-2 flex items-center gap-2 text-caption text-muted">
      to
      <select
        aria-label="Add to category"
        className="h-7 rounded-[var(--r)] border border-line bg-card px-2 text-table-cell text-ink"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Default placement</option>
        {targets.map((t) => (
          <option key={t.id} value={t.id}>{t.label}</option>
        ))}
      </select>
    </label>
  );
}

/** The popover's Internal toggle: gear the client is never quoted or billed for (convex/lib/internalLine.ts). Not remembered. */
export function InternalToggle({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="mb-2 flex items-center gap-2 text-caption text-muted">
      <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {INTERNAL_LABEL} <span className="text-muted">· not on the quote or invoice</span>
      </span>
    </label>
  );
}

/** `A` opens the add popover while no input, dialog or menu has focus. */
function useAddHotkey(onKey: () => void, enabled: boolean) {
  React.useEffect(() => {
    if (!enabled) return;
    function handle(e: KeyboardEvent) {
      if (eventKey(e) !== "a" || e.metaKey || e.ctrlKey || e.altKey || isShortcutSuppressed()) return;
      if (!document.querySelector('[data-shortcut-scope="equipment"]')) return;
      e.preventDefault();
      onKey();
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [onKey, enabled]);
}

export function EquipmentAdd({
  projectId,
  orgId,
  versionId,
  disabledReason,
  existingQtyByModel,
  showPhoneBar,
  invalidate,
  onOpenDialog,
  targets,
  templates,
  onApplyTemplate,
  onAddText,
}: {
  projectId: string;
  orgId?: string;
  versionId?: string;
  disabledReason?: string;
  existingQtyByModel?: ReadonlyMap<string, number>;
  /** The tab's one text line add: present = a `Text line` kind, landing in `to <category>` (else uncategorised). */
  onAddText?: (text: string, target: { categoryId?: string }) => Promise<unknown>;
  /** The job's categories, for `to <category>`. */
  targets?: AddTarget[];
  /** Saved group templates and the tab's one apply closure: both present = a `Templates` chip. */
  templates?: readonly AddTemplate[];
  onApplyTemplate?: (templateId: string, title: string, categoryId?: string) => Promise<void>;
  /** Phone: show the sticky red `+ Add line` bar (the BulkBar replaces it while anything is ticked). */
  showPhoneBar: boolean;
  invalidate: () => void;
  onOpenDialog: (kind: UnifiedAddKind, modelId?: string) => void;
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = React.useState(false);
  const close = React.useCallback(() => setOpen(false), []);
  const [targetId, setTargetId] = React.useState("");
  // Component state only (not the URL, not storage): a new popover starts billable.
  const [internal, setInternal] = React.useState(false);
  const [justAdded, setJustAdded] = React.useState<JustAdded[]>([]);
  const onAdded = React.useCallback((e: JustAdded) => setJustAdded((l) => pushJustAdded(l, e)), []);
  // A category that was deleted since it was picked falls back to the default placement.
  const categoryId = targets?.some((t) => t.id === targetId) ? targetId : undefined;
  const { search, add, openDialog, removeAdded } = useEquipmentAdd({
    projectId,
    orgId,
    versionId,
    existingQtyByModel,
    invalidate,
    onOpenDialog,
    onDialogOpened: close,
    categoryId,
    internal,
    onAdded,
    templates,
    onApplyTemplate,
    onAddText,
  });
  const disabled = !!disabledReason;
  useAddHotkey(() => setOpen(true), !disabled);

  const command = (
    <>
    <TargetPicker targets={targets ?? []} value={categoryId ?? ""} onChange={setTargetId} />
    <InternalToggle checked={internal} onChange={setInternal} />
    <AddBarCommand
      kinds={kindsFor(templates, onApplyTemplate, onAddText)}
      allLabel="All"
      search={search}
      onAdd={add}
      // A template has no editor: a second Enter on it does nothing rather than opening a form for a kind that is not one.
      onOpenEditor={(r) => openEditorFor(r, openDialog)}
      placeholder="Model, kit, asset tag, supplier item…"
      disabled={disabled}
      autoFocus
      onDone={close}
    />
    <JustAddedStrip
      items={justAdded}
      onRemove={(id) => {
        void removeAdded(id);
        setJustAdded((l) => l.filter((e) => e.lineId !== id));
      }}
    />
    </>
  );

  if (isMobile) {
    return (
      <div data-tour-anchor="tour-equipment-add">
        {showPhoneBar && !disabled ? (
          <PinnedAboveBottomNav>
            <Button type="button" variant="primary" className="w-full" onClick={() => setOpen(true)}>
              <Plus aria-hidden="true" />
              Add line
            </Button>
          </PinnedAboveBottomNav>
        ) : null}
        <BottomSheet open={open} onOpenChange={setOpen} title="Add to the job">
          <div className="px-4 pb-2">{command}</div>
        </BottomSheet>
      </div>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="primary" size="sm" disabled={disabled} title={disabledReason} data-tour-anchor="tour-equipment-add">
          <Plus aria-hidden="true" />
          Add
          <kbd className="ml-1 rounded border border-line-2 px-1 font-mono text-[11px] opacity-80">A</kbd>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(460px,calc(100vw-2rem))] p-2">
        {command}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The inline add bar docked under a list. The job's Equipment tab no longer uses it (its
 * `+ Add` is `EquipmentAdd`); the new-job wizard's "What" step still does. Same search and
 * add logic as the popover: one hook, two chromes.
 */
export function EquipmentAddBar({
  projectId,
  orgId,
  versionId,
  disabledReason,
  invalidate,
  onOpenDialog,
  groups,
}: {
  projectId: string;
  orgId?: string;
  versionId?: string;
  disabledReason?: string;
  invalidate: () => void;
  onOpenDialog: (kind: UnifiedAddKind, modelId?: string) => void;
  /** Present on the wizard: adds the Groups kind. */
  groups?: GroupAddSource;
}) {
  const { search, add, openDialog } = useEquipmentAdd({ projectId, orgId, versionId, invalidate, onOpenDialog, groups });
  return (
    <AddBar
      kinds={groups ? [...ADD_KINDS, { key: "group", label: "Groups" }] : ADD_KINDS}
      search={search}
      onAdd={add}
      onOpenEditor={(r) => openDialog(dialogKindFor(r), r.kind === "gear" ? r.id : undefined)}
      placeholder="Add gear, a kit, or type a name…"
      disabled={!!disabledReason}
      className="mt-3"
    />
  );
}
