"use client";

import { createContext, useContext, useEffect } from "react";

import type { api } from "../../../../convex/_generated/api";

/** The one-shot location read the page is built on (`locations.detail`). */
export type LocationDetail = NonNullable<(typeof api.locations.detail)["_returnType"]>;

/** A list tab tells the page how many rows are ticked, so the phone's sticky Scan steps aside for the bulk bar. */
export const SelectionReportContext = createContext<(count: number) => void>(() => {});
export function useReportSelection(count: number) {
  const report = useContext(SelectionReportContext);
  useEffect(() => {
    report(count);
    return () => report(0);
  }, [count, report]);
}
