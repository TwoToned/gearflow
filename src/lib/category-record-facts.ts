import { effectiveTestDefaults, type CategoryTestDefaultsSource } from "../../convex/lib/categoryTestDefaults";
import { equipmentClassLabels } from "@/lib/status-labels";
import type { ColorIntent } from "@/lib/status-colors";

/**
 * A category's DERIVED words (UX Phase 14, 14b-5, section 9n.2): the header word and what Delete will do. Nothing stored:
 * the counts come from the live record read. Pure: the page and the tests read it.
 */
export interface CategoryCounts {
  models: number;
  kits: number;
  children: number;
}

interface RatedModel {
  dailyRate?: number | null;
  weeklyRate?: number | null;
}

/** Models with no sell rate at all (a model with a rate of 0 HAS a rate: 0 is a price, not a blank). */
export const modelsWithoutRates = (models: RatedModel[]): number => models.filter((m) => m.dailyRate == null && m.weeklyRate == null).length;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** `2 models without rates` (warning) when any model has no rate; otherwise `12 models` or `Empty`. */
export function categoryStateWord(counts: CategoryCounts, unrated: number): { label: string; intent: ColorIntent; outline?: boolean } {
  if (unrated > 0) return { label: `${plural(unrated, "model")} without rates`, intent: "warning" };
  if (counts.models + counts.kits + counts.children === 0) return { label: "Empty", intent: "neutral", outline: true };
  return { label: plural(counts.models, "model"), intent: "neutral" };
}

/**
 * The Overview's lead sentence. The header already prints the state word and the counts, so the lead says what they
 * mean: what is left to price, or that nothing is.
 */
export function categoryLead(counts: CategoryCounts, unrated: number): { text: string; warn: boolean } {
  if (unrated > 0) return { text: `${plural(unrated, "model")} without rates`, warn: true };
  if (counts.models + counts.kits + counts.children === 0) return { text: "Empty", warn: false };
  if (counts.models === 0) return { text: "No models of its own", warn: false };
  return { text: counts.models === 1 ? "Its model has a rate" : "Every model has a rate", warn: false };
}

/** `rootId` and every category below it (a parentId walk over a flat list): none of them may become its parent. */
export function subtreeIds(cats: { id: string; parentId?: string | null }[], rootId: string): string[] {
  const ids = new Set([rootId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of cats) {
      if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) {
        ids.add(c.id);
        grew = true;
      }
    }
  }
  return [...ids];
}

/** What Delete does to what is inside the category, in words (the confirm names it). */
export function deleteEffectText(counts: CategoryCounts, parentName: string | null): string {
  const parts: string[] = [];
  if (counts.models + counts.kits > 0) {
    const things = [counts.models > 0 ? plural(counts.models, "model") : "", counts.kits > 0 ? plural(counts.kits, "kit") : ""].filter(Boolean).join(" and ");
    parts.push(`${things} become Uncategorised`);
  }
  if (counts.children > 0) parts.push(`${counts.children === 1 ? "1 subcategory moves" : `${counts.children} subcategories move`} up to ${parentName ?? "the top level"}`);
  return parts.length ? `${parts.join("; ")}. You can undo it from the toast.` : "It is empty, so nothing else changes. You can undo it from the toast.";
}

/**
 * What a model with Test & tag on would INHERIT from its own category (D77), for the model sheet: `Class II · every 6
 * months`, or `null` when the category sets nothing the model has not set itself. A blank class or interval on the model
 * means "inherit"; one the model sets wins, so it is not listed here.
 */
export function inheritedTestDefaultsText(category: CategoryTestDefaultsSource | null | undefined, model: { defaultEquipmentClass?: string | null; testAndTagIntervalDays?: number | null }): string | null {
  const eff = effectiveTestDefaults(model, category);
  const parts = [
    eff.classFrom === "category" && eff.equipmentClass ? (equipmentClassLabels[eff.equipmentClass] ?? eff.equipmentClass) : null,
    eff.intervalFrom === "category" && eff.intervalMonths ? `every ${eff.intervalMonths} month${eff.intervalMonths === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}
