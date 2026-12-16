"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { defaultViewQueryFor } from "@/lib/list-default-view";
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
 * The saved default view, applied before the first render: when the list opens with no
 * list params and its default is already known (`list-default-view`), the state IS the
 * default from the start and the URL is brought in line with a `replace` (no extra Back
 * step). Only on mount: once the URL carries list params, or the user clears them
 * ("Clear view"), the URL alone is the state again.
 */
function useDefaultOnOpen(spec: ListUrlSpec, raw: string, pathname: string, router: ReturnType<typeof useRouter>): string {
  const [pending, setPending] = useState(() =>
    hasNoListParams(new URLSearchParams(raw), spec) ? defaultViewQueryFor(spec) || null : null,
  );
  const pristine = hasNoListParams(new URLSearchParams(raw), spec);
  // The URL now has list params (ours, or a link the user followed): the default is done.
  if (pending !== null && !pristine) setPending(null);
  const href = pending !== null ? `${pathname}?${withDefault(raw, pending)}` : null;
  useEffect(() => {
    if (href) router.replace(href, { scroll: false });
    // Once, on open: later clears must not bring the default back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return pending !== null && pristine ? withDefault(raw, pending) : raw;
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
