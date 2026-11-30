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
import { api } from "../../../convex/_generated/api";
import type { UnifiedAddKind } from "./unified-add-dialog";
import { isShortcutSuppressed } from "./use-row-shortcuts";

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

function modelResults(models: ModelHit[], existing: ReadonlyMap<string, number> | undefined, labels: Map<string, string>): AddBarResult[] {
  return models
    .filter((m) => m.isActive === true)
    .slice(0, 8)
    .map((m) => {
      labels.set(m.id, m.name);
      const rate = m.dailyRate != null ? `$${m.dailyRate}/day` : undefined;
      const detail = [rate, alreadyHereHint(existing?.get(m.id))].filter(Boolean).join(" · ");
      return { id: m.id, kind: "gear", title: m.name, subtitle: m.manufacturer, detail: detail || undefined };
    });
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

function useEquipmentAdd({
  projectId,
  orgId,
  versionId,
  existingQtyByModel,
  invalidate,
  onOpenDialog,
  onDialogOpened,
}: {
  projectId: string;
  orgId?: string;
  versionId?: string;
  /** Quantity of each model already on the job (for the combine hint). */
  existingQtyByModel?: ReadonlyMap<string, number>;
  invalidate: () => void;
  onOpenDialog: (kind: UnifiedAddKind, modelId?: string) => void;
  onDialogOpened?: () => void;
}) {
  const convex = useConvex();
  const writes = useLineItemWrites();
  const labels = React.useRef(new Map<string, string>());

  const search = React.useCallback(
    async (query: string, kind: string | null): Promise<AddBarResult[]> => {
      if (kind && DIALOG_KINDS[kind]) {
        return [{ id: `dialog:${kind}`, kind, title: `Add "${query}" as a ${DIALOG_NOUN[kind]}`, detail: "Opens the form" }];
      }
      if (!orgId) return [];
      const models = kind === "kit" ? [] : modelResults((await convex.query(api.search.models, { orgId, query })) as ModelHit[], existingQtyByModel, labels.current);
      const kits = kind === "gear" ? [] : kitResults((await convex.query(api.search.kits, { orgId, query })) as KitHit[], labels.current);
      // Free text with no chip chosen also offers the two kinds that are not in the catalogue.
      return [...models, ...kits, ...(kind === null ? freeTextOffers(query) : [])];
    },
    [convex, orgId, existingQtyByModel],
  );

  const openDialog = React.useCallback(
    (kind: UnifiedAddKind, modelId?: string) => {
      if (modelId === undefined) onOpenDialog(kind);
      else onOpenDialog(kind, modelId);
      onDialogOpened?.();
    },
    [onOpenDialog, onDialogOpened],
  );

  const add = React.useCallback(
    async (r: AddBarResult) => {
      if (DIALOG_KINDS[r.kind]) return openDialog(dialogKindFor(r));
      if (!writes.enabled) return void toast.error("Not ready, try again in a moment.");
      try {
        // Blank price: the server auto-prices (and leaves a rate-less model unpriced).
        const res =
          r.kind === "kit"
            ? await writes.addKit(projectId, r.id, { pricingMode: "KIT_PRICE", kitLabel: labels.current.get(r.id) ?? r.title, versionId })
            : await writes.add(
                projectId,
                lineItemSchema.parse({ type: "EQUIPMENT", modelId: r.id, description: r.title, quantity: 1 }),
                { allowOverbook: false, forceSeparate: false, includeAccessories: true, versionId },
              );
        invalidate();
        const merged = "merged" in res && res.merged;
        toast.success(merged ? `${r.title}: combined with an existing line` : `Added ${r.title}`, {
          // Undoing a merge would delete the line it merged into, so only a fresh line gets Undo.
          action: merged
            ? undefined
            : {
                label: "Undo",
                onClick: () =>
                  void writes
                    .remove(res.id)
                    .then(invalidate)
                    .catch((e: unknown) => toast.error(e instanceof Error ? e.message : "Could not undo")),
              },
        });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not add. Press Enter again to open the form.");
      }
    },
    [writes, projectId, versionId, invalidate, openDialog],
  );

  return { search, add, openDialog };
}

/** `A` opens the add popover while no input, dialog or menu has focus. */
function useAddHotkey(onKey: () => void, enabled: boolean) {
  React.useEffect(() => {
    if (!enabled) return;
    function handle(e: KeyboardEvent) {
      if (e.key.toLowerCase() !== "a" || e.metaKey || e.ctrlKey || e.altKey || isShortcutSuppressed()) return;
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
}: {
  projectId: string;
  orgId?: string;
  versionId?: string;
  disabledReason?: string;
  existingQtyByModel?: ReadonlyMap<string, number>;
  /** Phone: show the sticky red `+ Add line` bar (the BulkBar replaces it while anything is ticked). */
  showPhoneBar: boolean;
  invalidate: () => void;
  onOpenDialog: (kind: UnifiedAddKind, modelId?: string) => void;
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = React.useState(false);
  const close = React.useCallback(() => setOpen(false), []);
  const { search, add, openDialog } = useEquipmentAdd({
    projectId,
    orgId,
    versionId,
    existingQtyByModel,
    invalidate,
    onOpenDialog,
    onDialogOpened: close,
  });
  const disabled = !!disabledReason;
  useAddHotkey(() => setOpen(true), !disabled);

  const command = (
    <AddBarCommand
      kinds={ADD_KINDS}
      allLabel="All"
      search={search}
      onAdd={add}
      onOpenEditor={(r) => openDialog(dialogKindFor(r), r.kind === "gear" ? r.id : undefined)}
      placeholder="Model, kit, asset tag, supplier item…"
      disabled={disabled}
      autoFocus
      onDone={close}
    />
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
}: {
  projectId: string;
  orgId?: string;
  versionId?: string;
  disabledReason?: string;
  invalidate: () => void;
  onOpenDialog: (kind: UnifiedAddKind, modelId?: string) => void;
}) {
  const { search, add, openDialog } = useEquipmentAdd({ projectId, orgId, versionId, invalidate, onOpenDialog });
  return (
    <AddBar
      kinds={ADD_KINDS}
      search={search}
      onAdd={add}
      onOpenEditor={(r) => openDialog(dialogKindFor(r), r.kind === "gear" ? r.id : undefined)}
      placeholder="Add gear, a kit, or type a name…"
      disabled={!!disabledReason}
      className="mt-3"
    />
  );
}
