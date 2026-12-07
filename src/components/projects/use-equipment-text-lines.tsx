"use client";

import * as React from "react";
import { useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useSession } from "@/lib/auth-client";
import { announceListWrite } from "@/lib/list-write-toast";
import { showError } from "@/lib/show-error";
import { api } from "../../../convex/_generated/api";
import { CATEGORY_SUBTITLE_MAX, TEXT_LINE_MAX, checkCategorySubtitle, checkTextLineText } from "../../../convex/lib/textLine";
import type { CategoryData, LineItemData } from "./equipment-row-types";

/**
 * Text lines and category subtitles on the Equipment tab (FEATUREDOCS/10 "Text lines" / "Category subtitles").
 * Every write is the ONE Convex writer (`lineItemTextWrites.*`, `projectCategoriesWrites.setCategorySubtitleNative`)
 * and every toast hands that write's own exact Undo (ids only: the line id + the forward `auditId`) to
 * `announceListWrite`, so the toast and any second surface can never disagree about whether it was undone.
 * The words are checked with the server's own `checkTextLineText` / `checkCategorySubtitle` before sending, so a blank
 * text line is refused here with the server's wording rather than after a round trip.
 */

/** Where a new text line lands: a category, a Project Group (its member), or neither (uncategorised). */
interface TextLineTarget {
  categoryId?: string;
  groupId?: string;
  /** `Audio > Foh rig`, for the add dialog's title. */
  label?: string;
}

interface Deps {
  orgId?: string;
  projectId: string;
  /** The VIEWED version (absent = live), so a line lands on the version on screen like every other add. */
  versionId?: string;
  /** Refresh the tab's reads after a write. */
  invalidate: () => void;
}

type Actor = { userId: string; userName: string };

/** A check failed before sending: say why (the server's own words) and write nothing. */
function refuse(message: string): false {
  toast.error(message);
  return false;
}

function useTextLineWrites({ orgId, projectId, versionId, invalidate }: Deps) {
  const { data: session } = useSession();
  const addM = useMutation(api.lineItemTextWrites.addTextLineNative);
  const undoAddM = useMutation(api.lineItemTextWrites.undoAddTextLineNative);
  const editM = useMutation(api.lineItemTextWrites.editTextLineNative);
  const undoEditM = useMutation(api.lineItemTextWrites.undoEditTextLineNative);
  const removeM = useMutation(api.lineItemTextWrites.removeTextLineNative);
  const undoRemoveM = useMutation(api.lineItemTextWrites.undoRemoveTextLineNative);
  const subtitleM = useMutation(api.projectCategoriesWrites.setCategorySubtitleNative);
  const undoSubtitleM = useMutation(api.projectCategoriesWrites.undoSetCategorySubtitleNative);

  const actor = (): Actor => ({ userId: session?.user.id ?? "", userName: session?.user.name ?? "" });
  /** The fields every call sends; `null` (and a toast) without an active organisation. */
  const base = () => {
    if (!orgId) {
      toast.error("Not ready, try again in a moment.");
      return null;
    }
    return { orgId, now: Date.now(), actor: actor() };
  };
  /** The ids-only reverse of a forward write, then a refresh. */
  const undoWith = (run: (b: { orgId: string; now: number; actor: Actor }) => Promise<unknown>) => async () => {
    const b = base();
    if (!b) return;
    await run(b);
    invalidate();
  };

  /** Adds a text line; `true` once it is written (the toast carries the exact Undo). */
  const add = async (text: string, target: TextLineTarget): Promise<boolean> => {
    const checked = checkTextLineText(text);
    if (!checked.ok) return refuse(checked.message);
    const b = base();
    if (!b) return false;
    const id = createId();
    const auditId = createId();
    try {
      await addM({ ...b, id, projectId, versionId, text: checked.value, categoryId: target.categoryId, groupId: target.groupId, auditId });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not add the text line" });
      return false;
    }
    invalidate();
    announceListWrite({
      title: "Text line added",
      undoneTitle: "Text line taken off",
      performUndo: undoWith((u) => undoAddM({ ...u, id, auditId })),
    });
    return true;
  };

  /** Saves new words; nothing changed = no write's Undo and no toast. Throws on failure (the inline editor reverts). */
  const edit = async (item: LineItemData, text: string): Promise<boolean> => {
    const checked = checkTextLineText(text);
    if (!checked.ok) return refuse(checked.message);
    const b = base();
    if (!b) return false;
    try {
      const res = await editM({ ...b, id: item.id, text: checked.value, auditId: createId() });
      invalidate();
      const auditId = res.auditId;
      if (!res.changed || !auditId) return true;
      announceListWrite({
        title: "Text line saved",
        undoneTitle: "Text line put back",
        performUndo: undoWith((u) => undoEditM({ ...u, id: item.id, auditId })),
      });
      return true;
    } catch (e) {
      showError(e, { fallbackTitle: "Could not save the text line" });
      return false;
    }
  };

  const remove = async (item: LineItemData): Promise<void> => {
    const b = base();
    if (!b) return;
    try {
      const res = await removeM({ ...b, id: item.id, auditId: createId() });
      invalidate();
      announceListWrite({
        title: "Text line deleted",
        undoneTitle: "Text line put back",
        performUndo: undoWith((u) => undoRemoveM({ ...u, id: item.id, auditId: res.auditId })),
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not delete the text line" });
    }
  };

  /** Sets (or, blank, clears) a category's subtitle; `true` once saved or when nothing changed. */
  const setSubtitle = async (cat: CategoryData, raw: string): Promise<boolean> => {
    const checked = checkCategorySubtitle(raw);
    if (!checked.ok) return refuse(checked.message);
    const b = base();
    if (!b) return false;
    try {
      const res = await subtitleM({ ...b, id: cat.id, subtitle: checked.value, auditId: createId() });
      invalidate();
      const auditId = res.auditId;
      if (!res.changed || !auditId) return true;
      announceListWrite({
        title: checked.value ? `Subtitle saved on ${cat.name}` : `Subtitle removed from ${cat.name}`,
        undoneTitle: "Subtitle put back",
        performUndo: undoWith((u) => undoSubtitleM({ ...u, id: cat.id, auditId })),
      });
      return true;
    } catch (e) {
      showError(e, { fallbackTitle: "Could not save the subtitle" });
      return false;
    }
  };

  return { add, edit, remove, setSubtitle };
}

/** What the one dialog asks for and how it saves. */
interface FieldSpec {
  title: string;
  description: string;
  initial: string;
  label: string;
  maxLength: number;
  placeholder: string;
  /** A blank value is a real answer (a subtitle cleared); otherwise Save waits for words. */
  allowBlank: boolean;
  saveLabel: string;
  /** `true` once done (the dialog closes); `false` keeps it open with the words intact. */
  save: (value: string) => Promise<boolean>;
}

/** The form inside the dialog. Keyed per opening, so its words start from `spec.initial` every time. */
function OneFieldForm({ spec, onClose }: { spec: FieldSpec; onClose: () => void }) {
  const [value, setValue] = React.useState(spec.initial);
  const [busy, setBusy] = React.useState(false);
  const blocked = value.trim() === "" && !spec.allowBlank;
  const submit = async () => {
    if (blocked) return;
    setBusy(true);
    try {
      if (await spec.save(value)) onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>{spec.title}</DialogTitle>
        <DialogDescription>{spec.description}</DialogDescription>
      </DialogHeader>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="space-y-4"
      >
        <Input value={value} onChange={(e) => setValue(e.target.value)} maxLength={spec.maxLength} aria-label={spec.label} placeholder={spec.placeholder} autoFocus />
        <DialogFooter>
          <Button type="button" variant="line" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy} disabled={blocked}>{spec.saveLabel}</Button>
        </DialogFooter>
      </form>
    </>
  );
}

type Open =
  | { kind: "add"; target: TextLineTarget }
  | { kind: "edit"; item: LineItemData }
  | { kind: "subtitle"; cat: CategoryData }
  | null;

/** What the open dialog says and saves. */
function dialogProps(open: NonNullable<Open>, w: ReturnType<typeof useTextLineWrites>): FieldSpec {
  if (open.kind === "subtitle") {
    return {
      title: open.cat.subtitle ? `Edit the subtitle of ${open.cat.name}` : `Add a subtitle to ${open.cat.name}`,
      description: "A short muted line under the category on this tab and on the quote and invoice. Leave it blank to remove it.",
      initial: open.cat.subtitle ?? "",
      label: "Subtitle",
      maxLength: CATEGORY_SUBTITLE_MAX,
      placeholder: "Supplied with all cabling",
      allowBlank: true,
      saveLabel: "Save",
      save: (v: string) => w.setSubtitle(open.cat, v),
    };
  }
  const editing = open.kind === "edit";
  return {
    title: editing ? "Edit text line" : open.target.label ? `Add a text line to ${open.target.label}` : "Add a text line",
    description: "Words printed in this place on the quote and invoice. Never priced or counted.",
    initial: editing ? (open.item.description ?? "") : "",
    label: "Text",
    maxLength: TEXT_LINE_MAX,
    placeholder: "Stage left",
    allowBlank: false,
    saveLabel: editing ? "Save" : "Add",
    save: (v: string) => (editing ? w.edit(open.item, v) : w.add(v, open.target)),
  };
}

/**
 * The tab's text line + subtitle verbs and the one dialog they open. `overlays` renders once in the tab; every
 * function here is a handler the sections hand to a row or head ⋯ (or the `+ Add` bar's `Text line` kind).
 */
export function useEquipmentTextLines(deps: Deps) {
  const writes = useTextLineWrites(deps);
  // `open` keeps the last request while the dialog animates shut; `n` re-keys the form on every opening.
  const [state, setState] = React.useState<{ open: Open; shown: boolean; n: number }>({ open: null, shown: false, n: 0 });
  const show = (open: NonNullable<Open>) => setState((s) => ({ open, shown: true, n: s.n + 1 }));
  const close = React.useCallback(() => setState((s) => ({ ...s, shown: false })), []);
  const spec = state.open ? dialogProps(state.open, writes) : null;
  const overlays = (
    <Dialog open={state.shown} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-md">{spec && <OneFieldForm key={state.n} spec={spec} onClose={close} />}</DialogContent>
    </Dialog>
  );
  return {
    overlays,
    /** The `+ Add` bar's `Text line` kind: adds straight away (no dialog). */
    add: writes.add,
    /** The inline title editor's save (desktop): blank is refused, never saved. */
    editInline: (item: LineItemData, text: string) => writes.edit(item, text),
    remove: (item: LineItemData) => void writes.remove(item),
    openAdd: (target: TextLineTarget) => show({ kind: "add", target }),
    openEdit: (item: LineItemData) => show({ kind: "edit", item }),
    openSubtitle: (cat: CategoryData) => show({ kind: "subtitle", cat }),
  };
}
