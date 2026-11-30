"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { parseEquipmentFilter, type EquipmentFilter, type EquipmentFilterState } from "@/lib/equipment-filter";

/** How long a keystroke waits before it reaches the URL (the list filters live off local state). */
const URL_DEBOUNCE_MS = 250;

/**
 * The Equipment tab's Find and Filter, kept in the URL like `ListPage` does:
 * `?q=` and `?filter=` (defaults omitted, junk dropped). The typed text is held
 * locally so typing never waits on a navigation, and is written to the URL
 * after a short pause; a URL change from outside (a readiness deep-link, back)
 * flows back in.
 */
export function useEquipmentFilter(): {
  state: EquipmentFilterState;
  setQuery: (q: string) => void;
  setFilter: (f: EquipmentFilter) => void;
  clear: () => void;
} {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const urlQ = searchParams.get("q") ?? "";
  const filter = parseEquipmentFilter(searchParams.get("filter"));

  const [q, setQ] = useState(urlQ);
  const lastWritten = useRef(urlQ);
  useEffect(() => {
    // An outside change (not our own debounced write) replaces the local text.
    if (urlQ !== lastWritten.current) {
      lastWritten.current = urlQ;
      setQ(urlQ);
    }
  }, [urlQ]);

  const write = useCallback(
    (patch: { q?: string; filter?: EquipmentFilter }) => {
      const params = new URLSearchParams(searchParams.toString());
      if (patch.q !== undefined) {
        if (patch.q.trim()) params.set("q", patch.q);
        else params.delete("q");
      }
      if (patch.filter !== undefined) {
        if (patch.filter === "all") params.delete("filter");
        else params.set("filter", patch.filter);
      }
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname, searchParams],
  );

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const setQuery = useCallback(
    (next: string) => {
      setQ(next);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        lastWritten.current = next.trim() ? next : "";
        write({ q: next });
      }, URL_DEBOUNCE_MS);
    },
    [write],
  );
  const setFilter = useCallback((f: EquipmentFilter) => write({ filter: f }), [write]);
  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setQ("");
    lastWritten.current = "";
    write({ q: "", filter: "all" });
  }, [write]);

  return { state: useMemo(() => ({ q, filter }), [q, filter]), setQuery, setFilter, clear };
}
