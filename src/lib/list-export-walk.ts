import { EXPORT_ROW_CAP } from "@/lib/validations/list-export";

/**
 * Shared by every `Export this view` / `Print labels for this view` server action (a plain module: a
 * `"use server"` file may export only async functions). The result of an export, a page of a list read,
 * and the walk that reads every page of the view up to the row cap.
 */
export interface ViewExport {
  csv: string;
  count: number;
  truncated: boolean;
}

export interface Page<T> {
  items: T[];
  total: number;
}

/** Reads page after page until the view is exhausted or `cap` rows are held; `truncated` says it stopped short. */
export async function walkPages<T>(fetchPage: (page: number) => Promise<Page<T>>, cap = EXPORT_ROW_CAP): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let page = 1; rows.length < cap; page++) {
    const r = await fetchPage(page);
    rows.push(...r.items);
    if (r.items.length === 0 || rows.length >= r.total) return { rows, truncated: false };
  }
  return { rows: rows.slice(0, cap), truncated: true };
}
