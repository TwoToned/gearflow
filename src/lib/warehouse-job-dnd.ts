/**
 * Which rows a drop onto a Prepped case head moves (spec §9.2 "drag a line onto a case to move it"). Pure, so
 * the rule is testable without a pointer: a dragged row that is part of the ticked selection carries the whole
 * selection, otherwise just itself; a row already in the target section is left alone.
 */
import type { JobSection } from "@/lib/warehouse-job-rows";

/** The Loose section's key (`buildJobSections`); it takes a row OUT of its case. */
export const LOOSE_KEY = "loose";

export function dropRowIds(
  sections: readonly Pick<JobSection, "key" | "rows">[],
  activeId: string,
  selected: ReadonlySet<string>,
  overKey: string,
): string[] {
  const ids = selected.has(activeId) ? [...selected] : [activeId];
  const home = new Map<string, string>();
  for (const s of sections) for (const r of s.rows) home.set(r.id, s.key);
  // Accessory children have no section of their own (they ride their parent's): they always move.
  return ids.filter((id) => home.get(id) !== overKey);
}

/** The container id a section key stands for (`null` = Loose). */
export const containerOfSection = (key: string): string | null => (key === LOOSE_KEY ? null : key);
