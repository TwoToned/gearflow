"use client";

/**
 * Logistics' `+ Add` (the redesign, 2026-12): the SAME popover as the Equipment tab's
 * `+ Add` (`AddBarCommand` in a Popover, a bottom sheet on a phone, `A` to open). It
 * opens on a plain menu: the service kinds, then the org's templates, each with the day
 * it lands on; typing filters both, and a typed name nothing matches is offered as your
 * own service. Picking one creates it with the quick-add defaults and opens the service
 * sheet (one action: no second Enter, no chips). It owns no data and no write.
 */
import * as React from "react";
import { Bookmark, Plus } from "lucide-react";

import { AddBarCommand, type AddBarResult } from "@/components/ui/add-bar";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { PinnedAboveBottomNav } from "@/components/ui/bulk-bar";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import { TYPE_WORDS, type ServiceType } from "@/lib/logistics-model";
import { isShortcutSuppressed } from "../use-row-shortcuts";
import { TypeGlyph } from "./service-cells";
import { eventKey } from "@/lib/keyboard-event-key";

export interface ServiceTemplateLite {
  id: string;
  type: ServiceType;
  title: string;
  isActive?: boolean;
}

/** The menu's kinds, in the order a job runs. */
const ADD_TYPES: ServiceType[] = ["DELIVERY", "PICKUP", "BUMP_IN", "BUMP_OUT", "LABOUR", "CLIENT_PICKUP", "CLIENT_DROPOFF", "MISC"];

const OWN = "own:";

/** The result id encodes what to create: `type:BUMP_IN`, `tpl:<templateId>` or `own:<typed name>`. */
export function parseResultId(id: string): { type: ServiceType } | { templateId: string } | { ownTitle: string } {
  if (id.startsWith("tpl:")) return { templateId: id.slice(4) };
  if (id.startsWith(OWN)) return { ownTitle: id.slice(OWN.length) };
  return { type: id.slice(5) as ServiceType };
}

/**
 * What the menu lists for a query: matching kinds (section `Services`), matching active
 * templates (`Templates`), then, when the typed name is not exactly a kind or a template,
 * `Add "<name>" as your own service` (a Misc service with that title). `dayFor` prints
 * the day each kind lands on.
 */
export function serviceAddResults(
  query: string,
  templates: readonly ServiceTemplateLite[],
  dayFor: (type: ServiceType) => string = () => "",
): AddBarResult[] {
  const typed = query.trim();
  const q = typed.toLowerCase();
  const hit = (title: string) => !q || title.toLowerCase().includes(q);
  const kinds: AddBarResult[] = ADD_TYPES.filter((t) => hit(TYPE_WORDS[t])).map((t) => ({
    id: "type:" + t,
    kind: "service",
    section: "Services",
    title: TYPE_WORDS[t],
    icon: <TypeGlyph type={t} />,
    detail: dayFor(t) || undefined,
  }));
  const active = templates.filter((t) => t.isActive !== false);
  const tpls: AddBarResult[] = active.filter((t) => hit(t.title)).map((t) => ({
    id: "tpl:" + t.id,
    kind: "template",
    section: "Templates",
    title: t.title,
    icon: <Bookmark className="size-3.5" aria-hidden="true" />,
    detail: [TYPE_WORDS[t.type], dayFor(t.type)].filter(Boolean).join(" · "),
  }));
  const exact = ADD_TYPES.some((t) => TYPE_WORDS[t].toLowerCase() === q) || active.some((t) => t.title.toLowerCase() === q);
  const own: AddBarResult[] = typed && !exact
    ? [{ id: OWN + typed, kind: "own", title: `Add "${typed}" as your own service`, icon: <Plus className="size-3.5" aria-hidden="true" />, detail: "Opens the form" }]
    : [];
  return [...kinds, ...tpls, ...own];
}

/** `A` opens the add popover while the Logistics tab is on screen and nothing else has focus. */
function useAddHotkey(onKey: () => void, enabled: boolean) {
  React.useEffect(() => {
    if (!enabled) return;
    function handle(e: KeyboardEvent) {
      if (eventKey(e) !== "a" || e.metaKey || e.ctrlKey || e.altKey || isShortcutSuppressed()) return;
      if (!document.querySelector('[data-shortcut-scope="logistics"]')) return;
      e.preventDefault();
      onKey();
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [onKey, enabled]);
}

export interface LogisticsAddProps {
  templates: readonly ServiceTemplateLite[];
  /** Creates the picked service and opens its sheet (`useQuickAdd().add`). */
  onAdd: (r: AddBarResult) => Promise<void>;
  dayFor?: (type: ServiceType) => string;
  disabled?: boolean;
  /** Phone: show the pinned red `Add service` bar (the bulk bar takes that dock while anything is ticked). */
  showPhoneBar?: boolean;
}

export function LogisticsAdd({ templates, onAdd, dayFor, disabled, showPhoneBar = true }: LogisticsAddProps) {
  const isMobile = useIsMobile();
  const [open, setOpen] = React.useState(false);
  const openMenu = React.useCallback(() => setOpen(true), []);
  useAddHotkey(openMenu, !disabled && !isMobile);
  const search = React.useCallback(async (q: string) => serviceAddResults(q, templates, dayFor), [templates, dayFor]);
  const pick = async (r: AddBarResult) => {
    setOpen(false);
    await onAdd(r);
  };

  const command = (
    <>
      <AddBarCommand
        kinds={[]}
        browseAll
        search={search}
        onAdd={pick}
        onOpenEditor={() => {}}
        placeholder="Name a service, or pick one"
        disabled={disabled}
        autoFocus
        onDone={() => setOpen(false)}
      />
      <p className="hidden px-1 pt-2 text-caption text-muted [@media(pointer:fine)]:block">↵ add and open · ↑↓ move · esc close</p>
    </>
  );

  if (isMobile) {
    return (
      <>
        {showPhoneBar && !disabled ? (
          <PinnedAboveBottomNav>
            <Button type="button" variant="primary" className="w-full" onClick={openMenu}>
              <Plus aria-hidden="true" />
              Add service
            </Button>
          </PinnedAboveBottomNav>
        ) : null}
        <BottomSheet open={open} onOpenChange={setOpen} title="Add service">
          <div className="px-4 pb-2">{command}</div>
        </BottomSheet>
      </>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="primary" size="sm" disabled={disabled}>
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

/** The Crew view's red `+ Add` (`A`): opens Add crew for the whole job. */
export function AddCrewButton({ onClick }: { onClick: () => void }) {
  useAddHotkey(onClick, true);
  return (
    <Button type="button" variant="primary" size="sm" onClick={onClick}>
      <Plus aria-hidden="true" />
      Add
      <kbd className="ml-1 rounded border border-line-2 px-1 font-mono text-[11px] opacity-80">A</kbd>
    </Button>
  );
}
