"use client";

import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { SCROLL_CLIP_FADE, useScrollClip } from "@/hooks/use-scroll-clip";
import { cn } from "@/lib/utils";

export interface TabStripItem {
  value: string;
  label: string;
  /** `44` or `9/14` — shown muted after the word. */
  count?: string | number;
  /** A problem count shown in `error` red after the count (e.g. `2 overdue`). */
  alert?: string;
  /** An exception word (`Needs you`): the whole word and its count print red while the count is above 0. */
  danger?: boolean;
}

/**
 * The ONE underlined-word tab strip with counts (spec §10 as amended by D92):
 * `Equipment 44 · Tasks & notes 9/14`. Used by job and record pages. Controlled
 * (`value`/`onValueChange`), because tabs deep-link via `?tab=` and the
 * readiness list navigates between them. Radix supplies roles and the
 * arrow / Home / End keys. Scrolls sideways on a phone (no clipping), and
 * brings the active tab into view on mount.
 *
 * It renders the strip only; the page renders its own panels. (Give each
 * panel `role="tabpanel"` + `aria-labelledby={`${idPrefix}-${value}`}` if the
 * surface wants the full pattern.)
 */
/** One tab: the word, its muted count and its red alert; `danger` turns word and count red while the count is above 0. */
function TabTrigger({ item: t, idPrefix, phonePills }: { item: TabStripItem; idPrefix: string; phonePills: boolean }) {
  const alarming = !!t.danger && typeof t.count === "number" && t.count > 0;
  return (
    <TabsPrimitive.Trigger
      id={`${idPrefix}-${t.value}`}
      value={t.value}
      className={cn(
        "relative -mb-px shrink-0 whitespace-nowrap border-b-2 border-transparent py-3 text-ui-text font-medium text-muted",
        "[@media(pointer:coarse)]:min-h-11",
        phonePills ? "md:data-[state=active]:border-ink data-[state=active]:text-ink" : "data-[state=active]:border-ink data-[state=active]:text-ink",
        alarming && "text-red-text data-[state=active]:text-red-text",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
        phonePills &&
          "max-md:mb-0 max-md:rounded-full max-md:border max-md:border-b max-md:border-line-2 max-md:px-3 max-md:py-1.5 max-md:text-table-cell max-md:font-semibold max-md:text-ink-2 max-md:data-[state=active]:border-control-line max-md:data-[state=active]:bg-elev",
      )}
    >
      {t.label}
      {t.count !== undefined ? (
        <>
          {" "}
          <span className={cn("tabular-nums", alarming ? "text-red-text" : "text-muted")}>{t.count}</span>
        </>
      ) : null}
      {t.alert ? (
        <>
          {" "}
          <span className="tabular-nums text-red-text">{t.alert}</span>
        </>
      ) : null}
    </TabsPrimitive.Trigger>
  );
}

export function TabStrip({
  items,
  value,
  onValueChange,
  idPrefix = "tab",
  className,
  phonePills = false,
  "aria-label": ariaLabel = "Sections",
}: {
  items: TabStripItem[];
  value: string;
  onValueChange: (value: string) => void;
  idPrefix?: string;
  className?: string;
  /** Opt-in: below `md` the underlined words become 32px outline pills (prototype `.phonetabs .chip`). */
  phonePills?: boolean;
  "aria-label"?: string;
}) {
  const listRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    const list = listRef.current;
    if (!list || list.scrollWidth <= list.clientWidth) return;
    const active = list.querySelector<HTMLElement>('[data-state="active"]');
    if (!active) return;
    const lr = list.getBoundingClientRect();
    const ar = active.getBoundingClientRect();
    list.scrollBy({ left: ar.left - lr.left - list.clientWidth / 2 + ar.width / 2 });
  }, []);
  const [listEl, setListEl] = React.useState<HTMLDivElement | null>(null);
  const clipped = useScrollClip(listEl, "x");
  const setList = React.useCallback((el: HTMLDivElement | null) => {
    listRef.current = el;
    setListEl(el);
  }, []);

  return (
    <TabsPrimitive.Root value={value} onValueChange={onValueChange}>
      <TabsPrimitive.List
        ref={setList}
        aria-label={ariaLabel}
        className={cn(
          "flex min-w-0 max-w-full items-end gap-6 overflow-x-auto border-b border-line",
          "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          phonePills && "max-md:gap-1.5 max-md:py-1",
          // More tabs to the right than fit: fade the last visible word so the strip reads as scrollable, never as a
          // tab cut off under the control beside it.
          clipped && SCROLL_CLIP_FADE.x,
          className,
        )}
        data-clipped={clipped ? "true" : undefined}
      >
        {items.map((t) => (
          <TabTrigger key={t.value} item={t} idPrefix={idPrefix} phonePills={phonePills} />
        ))}
      </TabsPrimitive.List>
    </TabsPrimitive.Root>
  );
}
