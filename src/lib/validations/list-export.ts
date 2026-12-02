import { z } from "zod";

/**
 * The input of an `Export this view (CSV)` server action (R-8.6.2): the list's own URL query string (so the
 * server rebuilds the filters from the SAME spec the page parsed, never trusting caller-built filter objects)
 * and a mount-time clock snapshot for the date presets and derived segments.
 */
export const listViewExportSchema = z.object({
  query: z.string().max(2000),
  now: z.number().int().positive(),
});

export type ListViewExportInput = z.input<typeof listViewExportSchema>;

/** Rows an export will walk at most; past it the file says so rather than silently stopping. */
export const EXPORT_ROW_CAP = 5000;
export const EXPORT_PAGE_SIZE = 250;

/** Labels one `Print labels for this view` sheet will hold at most (a browser-print grid, not a file). */
export const LABEL_ROW_CAP = 500;
