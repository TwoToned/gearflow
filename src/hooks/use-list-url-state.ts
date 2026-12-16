"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { defaultViewQueryFor, subscribeDefaultViews } from "@/lib/list-default-view";
import {
  hasNoListParams,
  listParamKeys,
  parseListState,
  serializeListState,
  type ListUrlSpec,
  type ListUrlState,
} from "@/lib/list-url-state";

/** `push` makes Back work (segment/filter/sort/page); `replace` is for typing. */
export type UrlWriteMode = "push" | "replace";

/** The next URL: the list's own params replaced, any other param (`tab`) kept. */
function listHref(pathname: string, current: URLSearchParams, state: ListUrlState, spec: ListUrlSpec): string {
  const next = new URLSearchParams(current.toString());
  for (const k of listParamKeys(spec)) next.delete(k);
  for (const [k, v] of serializeListState(state, spec)) next.set(k, v);
  const qs = next.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

/** `raw` with the default view's list params added (any other param, like `tab`, kept). */
function withDefault(raw: string, query: string): string {
  const next = new URLSearchParams(raw);
  for (const [k, v] of new URLSearchParams(query)) next.set(k, v);
  return next.toString();
}

/**
 * The saved default view, applied as the list opens: while the list has no list params
 * and its default is known (`list-default-view`, in memory or from the device copy),
 * the state IS the default and the URL is brought in line with a `replace` (no extra
 * Back step). Known at mount, it is in place from the first render; loaded from the
 * device a moment later (a cold open), it applies then, before the rows come. Once the
 * URL has carried list params (ours, or a link), the URL alone is the state again, so
 * "Clear view" doesn't bring the default back. Server render: never (no device copy).
 */
function useDefaultOnOpen(spec: ListUrlSpec, raw: string, pathname: string, router: ReturnType<typeof useRouter>): string {
  const known = useSyncExternalStore(
    subscribeDefaultViews,
    () => defaultViewQueryFor(spec) || null,
    () => null,
  );
  const pristine = hasNoListParams(new URLSearchParams(raw), spec);
  const [done, setDone] = useState(false);
  if (!done && !pristine) setDone(true);
  const apply = !done && pristine ? known : null;
  useEffect(() => {
    if (apply !== null) router.replace(`${pathname}?${withDefault(raw, apply)}`, { scroll: false });
    // Once per default to apply; the URL change then marks it done.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apply]);
  return apply !== null ? withDefault(raw, apply) : raw;
}

/**
 * A list page's state IS the URL (D11). Reads the codec from `useSearchParams`
 * (invalid params dropped) and writes through `router.push`/`replace`.
 * `spec` must be a module constant: it keys the memo.
 */
export function useListUrlState(spec: ListUrlSpec): {
  state: ListUrlState;
  setState: (next: ListUrlState, mode?: UrlWriteMode) => void;
} {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const raw = useDefaultOnOpen(spec, params.toString(), pathname, router);
  const state = useMemo(() => parseListState(new URLSearchParams(raw), spec), [raw, spec]);
  const setState = useCallback(
    (next: ListUrlState, mode: UrlWriteMode = "push") => {
      const href = listHref(pathname, new URLSearchParams(raw), next, spec);
      if (mode === "replace") router.replace(href, { scroll: false });
      else router.push(href, { scroll: false });
    },
    [pathname, raw, router, spec],
  );
  return { state, setState };
}
