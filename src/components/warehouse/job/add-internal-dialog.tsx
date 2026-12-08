"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { INTERNAL_LABEL } from "@/lib/vocabulary";
import type { AddInternalInput, InternalPick } from "@/components/warehouse/job/use-add-internal";

type Mode = "stock" | "custom";

/** What the dialog needs from its host: the catalogue read, the job's Internal categories and the one write. */
export interface AddInternalDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The job's Internal categories only (the server refuses any other); empty = the server places it. */
  categories: ReadonlyArray<{ id: string; name: string }>;
  /** The models / kits matching a typed query (the Equipment tab's own search reads). */
  search: (query: string) => Promise<InternalPick[]>;
  pending: boolean;
  onSubmit: (input: AddInternalInput) => Promise<void>;
}

/** The first whole number in a quantity box, 1..9999 (the write's own bounds), else null. */
function parseQuantity(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 9999 ? n : null;
}

function PickList({ search, picked, onPick }: { search: AddInternalDialogProps["search"]; picked: InternalPick | null; onPick: (p: InternalPick) => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<InternalPick[]>([]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => { void search(query).then((r) => { if (live) setHits(r); }).catch(() => { if (live) setHits([]); }); }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [query, search]);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="internal-search">Model or kit</Label>
      <Input id="internal-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search models and kits" autoComplete="off" />
      <ul className="flex max-h-48 flex-col divide-y divide-line overflow-y-auto rounded-[var(--r)] ring-1 ring-line" aria-label="Results">
        {hits.map((h) => (
          <li key={`${h.kind}:${h.id}`}>
            <button
              type="button"
              aria-pressed={picked?.id === h.id}
              onClick={() => onPick(h)}
              className={cn("flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-ui-text hover:bg-card", picked?.id === h.id && "bg-card font-medium text-ink")}
            >
              <span className="truncate">{h.name}</span>
              <span className="text-caption text-muted">{h.kind === "kit" ? "Kit" : h.subtitle ?? "Model"}</span>
            </button>
          </li>
        ))}
        {hits.length === 0 && <li className="px-3 py-2 text-caption text-muted">No matches</li>}
      </ul>
    </div>
  );
}

/** Is there something to add: a picked model / kit, or a custom description of 1..500 characters? */
function isSubjectReady(mode: Mode, picked: InternalPick | null, description: string): boolean {
  if (mode !== "custom") return picked !== null;
  const words = description.trim();
  return words.length > 0 && words.length <= 500;
}

/** The write's input for the chosen subject (a custom item, a kit or a model), or null with nothing picked. */
function buildInput(mode: Mode, picked: InternalPick | null, description: string, categoryId: string, quantity: number): AddInternalInput | null {
  const base = { quantity, ...(categoryId ? { categoryId } : {}) };
  if (mode === "custom") return { ...base, description: description.trim() };
  if (!picked) return null;
  return { ...base, ...(picked.kind === "kit" ? { kitId: picked.id } : { modelId: picked.id }) };
}

function DescriptionField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="internal-description">Description</Label>
      <Input id="internal-description" value={value} onChange={(e) => onChange(e.target.value)} maxLength={500} placeholder="e.g. Gaffer tape, spare cables" />
    </div>
  );
}

function QuantityField({ value, disabled, invalid, onChange }: { value: string; disabled: boolean; invalid: boolean; onChange: (value: string) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="internal-qty">Quantity</Label>
      <Input id="internal-qty" inputMode="numeric" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} />
    </div>
  );
}

function SectionField({ categories, value, onChange }: { categories: AddInternalDialogProps["categories"]; value: string; onChange: (value: string) => void }) {
  if (categories.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="internal-category">Section</Label>
      <NativeSelect id="internal-category" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{categories[0].name} (default)</option>
        {categories.slice(1).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </NativeSelect>
    </div>
  );
}

function Body({ categories, search, pending, onSubmit, onCancel }: Omit<AddInternalDialogProps, "open" | "onOpenChange"> & { onCancel: () => void }) {
  const [mode, setMode] = useState<Mode>("stock");
  const [picked, setPicked] = useState<InternalPick | null>(null);
  const [description, setDescription] = useState("");
  const [qty, setQty] = useState("1");
  const [categoryId, setCategoryId] = useState("");
  const kitPicked = mode === "stock" && picked?.kind === "kit";
  const quantity = kitPicked ? 1 : parseQuantity(qty);
  const ready = isSubjectReady(mode, picked, description) && quantity !== null;
  const submit = () => {
    if (!ready || quantity === null) return;
    const input = buildInput(mode, picked, description, categoryId, quantity);
    if (input) void onSubmit(input);
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-ui-text text-muted">
        Adds it as {INTERNAL_LABEL} gear (not billed): it is held and prepped like any gear but never appears on the quote or invoice.
      </p>
      <div role="group" aria-label="What to add" className="flex gap-2">
        <Button type="button" size="sm" variant={mode === "stock" ? "primary" : "line"} aria-pressed={mode === "stock"} onClick={() => setMode("stock")}>From stock</Button>
        <Button type="button" size="sm" variant={mode === "custom" ? "primary" : "line"} aria-pressed={mode === "custom"} onClick={() => setMode("custom")}>Custom item</Button>
      </div>
      {mode === "stock" ? (
        <PickList search={search} picked={picked} onPick={setPicked} />
      ) : (
        <DescriptionField value={description} onChange={setDescription} />
      )}
      <QuantityField value={kitPicked ? "1" : qty} disabled={kitPicked} invalid={quantity === null} onChange={setQty} />
      <SectionField categories={categories} value={categoryId} onChange={setCategoryId} />
      <div className="flex justify-end gap-2">
        <Button variant="line" onClick={onCancel}>Cancel</Button>
        <Button disabled={!ready || pending} loading={pending} onClick={submit}>Add {INTERNAL_LABEL} gear</Button>
      </div>
    </div>
  );
}

/**
 * `+ Add internal` (FEATUREDOCS/12): the warehouse's one way to put gear on a job while prepping. It only ever
 * adds Internal gear (never quoted or billed), so the only placement choice is among the job's Internal
 * categories. A dialog on desktop, a bottom sheet on a phone. The write and its Undo toast are the host's.
 */
export function AddInternalDialog(props: AddInternalDialogProps) {
  const isMobile = useIsMobile();
  const { open, onOpenChange, ...body } = props;
  const close = () => onOpenChange(false);
  if (isMobile) {
    return (
      <BottomSheet open={open} onOpenChange={onOpenChange} title={`Add ${INTERNAL_LABEL} gear`} onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="px-4 pb-3">{open && <Body {...body} onCancel={close} />}</div>
      </BottomSheet>
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Add {INTERNAL_LABEL} gear</DialogTitle></DialogHeader>
        {open && <Body {...body} onCancel={close} />}
      </DialogContent>
    </Dialog>
  );
}
