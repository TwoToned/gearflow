/**
 * The asset page's `Last scan` fact (A9): when, who, where and what. Derived on read from records that
 * already exist (the newest scan log or check record); nothing is stored. Pure: the caller does the
 * org filtering and the person-name lookup.
 */
export interface ScanLike {
  scannedAt?: number;
  scannedById: string;
  action: string;
  location?: string;
}
export interface CheckLike {
  performedAt?: number;
  performedById: string;
  context: string;
}
export interface LastScanPick {
  at: number;
  /** The person's id (the caller resolves the name). */
  byId: string;
  /** The place the scan reported, when it reported one. */
  where: string | null;
  what: string;
}

const ACTION_WORDS: Record<string, string> = {
  CHECK_OUT: "Checked out",
  CHECK_IN: "Checked in",
  SCAN_VERIFY: "Scanned to verify",
  TRANSFER: "Moved",
};
const CONTEXT_WORDS: Record<string, string> = { PREP: "Prep check", RETURN: "Return check", AD_HOC: "Ad hoc check" };

/** The newest of the scans and checks, or null when there is none with a time. */
export function pickLastScan(scans: ScanLike[], checks: CheckLike[]): LastScanPick | null {
  const all: LastScanPick[] = [
    ...scans.filter((s) => (s.scannedAt ?? 0) > 0).map((s) => ({ at: s.scannedAt!, byId: s.scannedById, where: s.location?.trim() || null, what: ACTION_WORDS[s.action] ?? "Scanned" })),
    ...checks.filter((c) => (c.performedAt ?? 0) > 0).map((c) => ({ at: c.performedAt!, byId: c.performedById, where: null, what: CONTEXT_WORDS[c.context] ?? "Check" })),
  ];
  return all.length ? all.reduce((a, b) => (b.at > a.at ? b : a)) : null;
}
