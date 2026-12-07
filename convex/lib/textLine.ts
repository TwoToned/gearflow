/**
 * Text lines and category subtitles — the ONE home for what they are (R-3.1).
 *
 * A TEXT LINE is a `projectLineItems` row with `type: "TEXT"`: words the operator wrote to separate or annotate
 * gear ("— Stage left —", "All mics supplied with clips"). It sits in a category, inside a Project Group, or
 * uncategorised, exactly where any line can, and it is ordered and dragged like one. It carries ONLY its text
 * (`description`) and its placement (`categoryId`, `groupId`, `sortOrder`, version + lineage): no model, asset,
 * kit, quantity, price, status, units or children, ever.
 *
 * Why a line row and not a table of its own: placement, order, drag, versions, duplicate and templates already
 * work for line rows, so a text line inherits all of them instead of every copy path learning a second table.
 * The price is that every reader of line rows SEES it, so it is kept out of money, stock demand and warehouse
 * work by construction where it can be, and by this ONE predicate where it cannot:
 *  - money: it has no `lineTotal` (recalc sums 0) and `buildFinanceLines` skips it (a quote / invoice row or a
 *    Xero line is never made of it); allocation gives it no weight;
 *  - stock demand: it has no `modelId` / `assetId` / `bulkAssetId`, so no availability or overbooking sweep can
 *    key it;
 *  - warehouse work: it is not `type: "EQUIPMENT"`, so the floor stage, auto-status "deployable", packing and
 *    the pull sheet (which all test `type ?? "EQUIPMENT"`) never see it.
 * A new reader that counts or bills lines asks `isTextLine` once; it never re-tests `type === "TEXT"` itself.
 *
 * Writes: `convex/lineItemTextWrites.ts` is the ONE writer (add, edit, remove, each with an exact Undo). The
 * add / patch mutations take `LineItemType`, which has no `TEXT`, so they refuse one by construction, and
 * `patchNative` / `patchManyNative` refuse to touch a stored text line.
 *
 * A CATEGORY SUBTITLE is `projectCategories.subtitle`: a short muted line under the category head. Display only.
 *
 * Pure and ctx-free so `src/` imports it directly.
 */

/** The stored `type` of a text line. */
export const TEXT_LINE_TYPE = "TEXT" as const;

/** A text line's words: 1 to this many characters (after trimming). */
export const TEXT_LINE_MAX = 500;

/** A category subtitle: at most this many characters (after trimming); blank = no subtitle. */
export const CATEGORY_SUBTITLE_MAX = 120;

/** Is this line a text line? The ONE test. */
export function isTextLine(line: { type?: string | null } | null | undefined): boolean {
  return line?.type === TEXT_LINE_TYPE;
}

export type TextCheck = { ok: true; value: string } | { ok: false; message: string };

/** A text line's words, trimmed; refused when blank or too long. */
export function checkTextLineText(raw: string): TextCheck {
  const value = raw.trim();
  if (value.length === 0) return { ok: false, message: "Write something for the text line." };
  if (value.length > TEXT_LINE_MAX) return { ok: false, message: `A text line can be at most ${TEXT_LINE_MAX} characters.` };
  return { ok: true, value };
}

/** A category subtitle, trimmed; `null` = none (blank clears it); refused when too long. */
export function checkCategorySubtitle(raw: string | null | undefined): { ok: true; value: string | null } | { ok: false; message: string } {
  const value = (raw ?? "").trim();
  if (value.length > CATEGORY_SUBTITLE_MAX) {
    return { ok: false, message: `A category subtitle can be at most ${CATEGORY_SUBTITLE_MAX} characters.` };
  }
  return { ok: true, value: value.length === 0 ? null : value };
}
