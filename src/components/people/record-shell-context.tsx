"use client";

import * as React from "react";

/**
 * A record's phone dock holds ONE thing at a time: the sticky primary (`Edit`), or the BulkBar while rows are
 * ticked (prototype: "sticky Edit above bottom nav, replaced by bulk bar on tick"). `RecordRows` reports whether
 * it has a selection; `RecordShell` hides its sticky primary while any list does.
 */
const BulkSignal = React.createContext<((active: boolean) => void) | null>(null);

export const RecordBulkProvider = BulkSignal.Provider;

export function useRecordBulkSignal(active: boolean): void {
  const report = React.useContext(BulkSignal);
  React.useEffect(() => {
    if (!report) return;
    report(active);
    return () => report(false);
  }, [report, active]);
}
