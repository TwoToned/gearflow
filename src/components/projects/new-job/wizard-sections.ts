import type { CategoryData, GroupData, LineItemData } from "@/components/projects/equipment-row-types";
import { isTextLine } from "../../../../convex/lib/textLine";

/** One category head of the What step: its loose lines and its Project Groups (spec 7c.6, prototype `tr.grp`). */
export interface WizardSection {
  id: string;
  title: string;
  lines: LineItemData[];
  groups: GroupData[];
}

const UNCATEGORISED_SECTION = "uncategorised";

/**
 * A category's loose lines are top-level gear: a kit's members and accessories ride on their parent line. A text line
 * (words, convex/lib/textLine.ts) is not gear: the What step neither lists nor counts it (it shows on the job's
 * Equipment tab once the job is made).
 */
const topLevel = (lines: LineItemData[] | undefined): LineItemData[] => (lines ?? []).filter((l) => !l.isKitChild && !isTextLine(l));

/** A Project Group's members as the What step lists and counts them. */
export const groupMembers = (g: GroupData): LineItemData[] => topLevel(g.lineItems);

/** The draft's lines grouped under their category head; a head with nothing under it is dropped. */
export function wizardSections(
  categories: CategoryData[],
  uncategorizedItems: LineItemData[],
  uncategorizedGroups: GroupData[],
): WizardSection[] {
  const named: WizardSection[] = categories.map((c) => ({ id: c.id, title: c.name, lines: topLevel(c.lineItems), groups: c.groups ?? [] }));
  const loose: WizardSection = { id: UNCATEGORISED_SECTION, title: "Uncategorised", lines: topLevel(uncategorizedItems), groups: uncategorizedGroups };
  return [...named, loose].filter((s) => s.lines.length > 0 || s.groups.length > 0);
}

/** Every top-level line on the draft: loose lines and the members of its groups. */
export function sectionLines(sections: WizardSection[]): LineItemData[] {
  return sections.flatMap((s) => [...s.lines, ...s.groups.flatMap(groupMembers)]);
}

/** Lines still carrying no price (a blank is a missing price, never $0). Kit members are not priced on their own. */
export function unpricedCount(lines: LineItemData[]): number {
  return lines.filter((l) => !l.isContainerLineItem && (l.unitPrice == null || l.unitPrice === "")).length;
}

/** How many distinct category heads the lines sit under (the Review's `in n categories`). */
export function categoryCount(sections: WizardSection[]): number {
  return sections.length;
}

/** The short a draft carries, as the Schedule's bulk `Sub-hire n short` dialog wants it (one entry per model). */
export interface ShortModel {
  modelId: string;
  name: string;
  qty: number;
  dayStart: number;
  jobs: { id: string; name: string; projectNumber: string; qty: number }[];
}

/**
 * The given lines that are short, one entry per model (two lines of the same model add up): the draft is the one
 * "job" each model's shortfall sits on. A line with no model (custom, sub-hire) or nothing short is never listed.
 */
export function shortModels(
  lines: LineItemData[],
  overbooked: Record<string, { overBy: number } | undefined>,
  draft: { id: string; name: string; number: string },
): ShortModel[] {
  const byModel = new Map<string, ShortModel>();
  for (const l of lines) {
    const over = overbooked[l.id]?.overBy ?? 0;
    if (!l.modelId || over <= 0) continue;
    const qty = Math.min(over, l.quantity);
    const hit = byModel.get(l.modelId);
    if (hit) {
      hit.qty += qty;
      hit.jobs[0].qty += qty;
    } else {
      byModel.set(l.modelId, {
        modelId: l.modelId,
        name: l.model?.name ?? l.description ?? "Gear",
        qty,
        dayStart: 0,
        jobs: [{ id: draft.id, name: draft.name, projectNumber: draft.number, qty }],
      });
    }
  }
  return [...byModel.values()];
}
