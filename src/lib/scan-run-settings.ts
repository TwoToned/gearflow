import { SCAN_ACCESSORY_CHOICES, type ScanAccessoryChoice } from "./scan-accessory-choice";

/**
 * The scanner run's REMEMBERED settings (docs/designs/scanner-run-mode.md §6b): which value a chip starts on. Pure,
 * so the page, the chip's `Use the office default` row and the tests read ONE rule.
 *
 * - Check timing: the user's own choice, else `ask`.
 * - Accessories: the user's own choice, else the org's `scanAccessoryDefault`, else `ask`.
 *
 * `local` is what the user chose on this page since it opened (it wins at once, before the save comes back);
 * `null` there means "cleared back to the office default".
 */
export type ScanCheckTiming = "ask" | "inline" | "batch";

export interface SavedScanSettings {
  checkMode?: ScanCheckTiming;
  accessoryChoice?: ScanAccessoryChoice;
}

export function officeAccessoryDefault(orgDefault: unknown): ScanAccessoryChoice {
  return (SCAN_ACCESSORY_CHOICES as readonly unknown[]).includes(orgDefault) ? (orgDefault as ScanAccessoryChoice) : "ask";
}

export function effectiveCheckMode(local: ScanCheckTiming | undefined, saved: SavedScanSettings | null | undefined): ScanCheckTiming {
  return local ?? saved?.checkMode ?? "ask";
}

export function effectiveAccessoryChoice(
  local: ScanAccessoryChoice | null | undefined,
  saved: SavedScanSettings | null | undefined,
  officeDefault: ScanAccessoryChoice,
): ScanAccessoryChoice {
  if (local !== undefined) return local ?? officeDefault;
  return saved?.accessoryChoice ?? officeDefault;
}

/** Whether the user has their own accessory choice (so the chip offers `Use the office default`). */
export function hasOwnAccessoryChoice(local: ScanAccessoryChoice | null | undefined, saved: SavedScanSettings | null | undefined): boolean {
  if (local !== undefined) return local !== null;
  return saved?.accessoryChoice !== undefined;
}
