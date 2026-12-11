"use client";

import { useState } from "react";
import Link from "next/link";
import { useFinishSetupState } from "@/components/dashboard/finish-setup-checklist";
import { useActivationState } from "@/components/dashboard/activation-checklist";
import type { SetupPanelHalf, SetupPanelItem } from "@/components/dashboard/setup-panel-types";
import { announceListWrite } from "@/lib/list-write-toast";
import { capture, AnalyticsEvent } from "@/lib/analytics";
import { showError } from "@/lib/show-error";
import { cn, focusRing } from "@/lib/utils";

/**
 * Home's ONE setup panel (UX Phase 11, §6c.2; folded into Home B's footer): "Finish setup" (configure the company)
 * and "Get started" (do the first work) as one progress figure and one list of rows, each with a destination word.
 * Every row is derived from real org state; the only stored bits are the two per-(org, user) dismissals.
 */
export function useSetupPanel(orgId: string | undefined) {
  const setup = useFinishSetupState(orgId);
  const activation = useActivationState(orgId);
  const halves = [setup, activation].filter((h) => h.visible);
  const items = halves.flatMap((h) => h.items);
  return {
    setup,
    activation,
    halves,
    items,
    done: items.filter((i) => i.done).length,
    loading: setup.loading || activation.loading,
    /** Loaded, and either half is undismissed with something left to do. */
    visible: halves.length > 0,
    /** "Finish setup" while the setup half shows, else "Get started". */
    title: setup.visible ? "Finish setup" : "Get started",
  };
}

type SetupPanelModel = ReturnType<typeof useSetupPanel>;

/**
 * Dismiss both visible halves at once, with ONE Undo closure that reverses
 * exactly the rows this click created (§6c.2: Dismiss has Undo). A half
 * that was already dismissed returns null and is not touched by the Undo.
 */
async function dismissPanel(halves: SetupPanelHalf[], activation: SetupPanelHalf | null, activationDone: number): Promise<void> {
  // allSettled: one half failing must not lose the Undo for the half that DID dismiss.
  const settled = await Promise.allSettled(halves.map((h) => h.dismiss()));
  const created = halves.flatMap((h, i) => {
    const s = settled[i];
    return s.status === "fulfilled" && s.value ? [{ half: h, id: s.value }] : [];
  });
  const failed = settled.find((s): s is PromiseRejectedResult => s.status === "rejected");
  // Analytics only for a dismissal that happened.
  if (activation && created.some((c) => c.half === activation)) {
    capture(AnalyticsEvent.ActivationChecklistDismissed, { milestones_done: activationDone });
  }
  if (created.length > 0 || !failed) {
    announceListWrite({
      title: failed ? "Setup panel partly dismissed" : "Setup panel dismissed",
      undoneTitle: "Setup panel is back",
      performUndo: created.length
        ? async () => {
            await Promise.all(created.map((c) => c.half.undismiss(c.id)));
          }
        : undefined,
    });
  }
  if (failed) throw failed.reason;
}

export function SetupRow({ item }: { item: SetupPanelItem }) {
  return (
    <li className="break-inside-avoid">
      <Link
        href={item.href}
        className={cn("flex min-h-11 items-center gap-3 border-t border-line py-2 text-[13.5px]", focusRing, item.done ? "text-muted" : "text-ink")}
      >
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", item.done ? "bg-ok" : "bg-warn")} />
        {/* The step's own words win the row: they keep their width and the name after them takes what is left (a long
            model name once cut the step to `Add a piece of gear you…`). Without a name the step fills the row. */}
        <span className={cn("min-w-0 truncate", item.done && item.meta ? "flex-initial" : "flex-1", item.done && "line-through")}>{item.label}</span>
        {/* A name (the first model, the first job), so the sans face: mono is for ids and tags. */}
        {item.done && item.meta && <span className="min-w-0 flex-1 basis-0 truncate text-right text-[12.5px] text-muted" title={item.meta}>{item.meta}</span>}
        <span className="shrink-0 whitespace-nowrap text-[12.5px] text-muted">{item.done ? "done" : `${item.where} ›`}</span>
      </Link>
    </li>
  );
}

/** The unfolded panel: a progress strip with Dismiss, then the rows. Renders nothing once neither half has work. */
export function SetupPanelBody({ panel, id, className }: { panel: SetupPanelModel; id?: string; className?: string }) {
  const [busy, setBusy] = useState(false);
  if (!panel.visible) return null;
  const { items, done } = panel;

  const onDismiss = async () => {
    setBusy(true);
    try {
      await dismissPanel(panel.halves, panel.activation.visible ? panel.activation : null, panel.activation.doneCount);
    } catch (e) {
      showError(e, { fallbackTitle: "Couldn't dismiss the setup panel" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div id={id} className={className}>
      <div className="mb-2 flex items-center gap-4">
        <div className="flex max-w-[360px] flex-1 gap-1" aria-label={`${done} of ${items.length} done`} role="img">
          {[...items]
            .sort((a, b) => Number(b.done) - Number(a.done))
            .map((i) => (
              <span key={i.key} className={cn("h-[3px] flex-1 rounded-sm", i.done ? "bg-ink-2" : "bg-line-2")} />
            ))}
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void onDismiss()}
          className={cn("tap-area ml-auto rounded-sm text-[12.5px] font-semibold text-muted hover:text-ink disabled:opacity-50", focusRing)}
        >
          Dismiss
        </button>
      </div>
      <ul className="gap-x-8 sm:columns-2">
        {items.map((item) => (
          <SetupRow key={item.key} item={item} />
        ))}
      </ul>
    </div>
  );
}
