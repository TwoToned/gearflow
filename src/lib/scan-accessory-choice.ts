/**
 * The scanner run's Accessories chip (docs/designs/scanner-run-mode.md §5): what a pick scan of a parent with
 * accessories packs, and what the deploy gate pre-decides on Prepped. Pure, so the chip, the pick path and the gate
 * read ONE rule. `ask` keeps today's question.
 */
export type ScanAccessoryChoice = "ask" | "defaults" | "all" | "item";

export const ACCESSORY_CHOICE_WORDS: Record<ScanAccessoryChoice, string> = {
  ask: "Ask",
  defaults: "Defaults",
  all: "All",
  item: "Item only",
};

interface PickOption { optional: boolean; assetIds: string[] }

/**
 * A pick scan's narrowing under the chip, or `null` = ask. `includeAccessoryIds` undefined packs everything (the
 * server's full roll-up); `[]` packs the parent alone; a list packs exactly those.
 */
export function pickNarrowing(choice: ScanAccessoryChoice, options: readonly PickOption[]): { includeAccessoryIds?: string[] } | null {
  if (choice === "ask") return null;
  if (choice === "all") return {};
  if (choice === "item") return { includeAccessoryIds: [] };
  const defaults = options.filter((o) => !o.optional);
  if (defaults.length === options.length) return {};
  return { includeAccessoryIds: defaults.flatMap((o) => o.assetIds) };
}

interface GateRow { id: string; tier: "DEFAULT" | "OPTIONAL" }
export type GatePrefill = Record<string, { action: "pack" | "leave" } | undefined>;

/**
 * The deploy gate's starting decisions under the chip: `all` packs every row now, `defaults` packs the DEFAULT rows and
 * leaves the OPTIONAL ones, `item` leaves every row. A DEFAULT left behind still needs its reason on the card.
 */
export function gatePrefill(choice: ScanAccessoryChoice, rows: readonly GateRow[]): GatePrefill {
  if (choice === "ask") return {};
  const out: GatePrefill = {};
  for (const r of rows) {
    const pack = choice === "all" || (choice === "defaults" && r.tier === "DEFAULT");
    out[r.id] = { action: pack ? "pack" : "leave" };
  }
  return out;
}

/** The gate needs no card: every row is pre-decided as Leave on an OPTIONAL accessory (no reason, nothing to pack). */
export function gateSettlesItself(rows: readonly GateRow[], prefill: GatePrefill): boolean {
  return rows.length > 0 && rows.every((r) => r.tier === "OPTIONAL" && prefill[r.id]?.action === "leave");
}
