import { formatLabel, projectStatusLabels } from "@/lib/status-labels";

/**
 * How an audit row reads in a Recent list (job Overview, every record Overview). The stored summary is the audit
 * trail and stays as written; this only shapes the WORDS on screen (DESIGN.md: a surface answers, it never dumps):
 * - a status enum after `from` / `to` reads as its label (`from Confirmed to Out`, never `from CONFIRMED to CHECKED_OUT`);
 * - `1 line(s)` reads `1 line`, `3 line(s)` reads `3 lines`;
 * - on the record's own page it says `the job`, not `project 261203 - Brag NYE Console Hire` about itself;
 * - consecutive identical rows (same person, same words) collapse to one with `n times`.
 */
export interface RecentSelf {
  /** The record's own number (`261203`): `project 261203[ - name]` reads `the job`. */
  number?: string | null;
  name?: string | null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function readableSummary(summary: string, self?: RecentSelf): string {
  let out = summary
    .replace(/\b(\d+) ([A-Za-z]+)\(s\)/g, (_m, n: string, w: string) => `${n} ${n === "1" ? w : `${w}s`}`)
    .replace(/\b(from|to) ([A-Z][A-Z_]{2,})\b/g, (_m, word: string, key: string) => `${word} ${projectStatusLabels[key] ?? formatLabel(key)}`);
  if (self?.number) {
    const num = escape(self.number);
    if (self.name) out = out.replace(new RegExp(`\\bproject ${num} - ${escape(self.name)}`, "g"), "the job");
    out = out.replace(new RegExp(`\\bproject ${num}\\b`, "g"), "the job");
    out = out.replace(/\bon project\b/g, "on the job");
  }
  return out;
}

export interface RecentLine<T> {
  row: T;
  summary: string;
  /** How many consecutive identical rows this line stands for (1 = just this one). */
  times: number;
}

/** Newest first in, newest first out: at most `max` lines after collapsing consecutive repeats. */
export function collapseRecent<T extends { userName?: string | null; summary?: string }>(rows: readonly T[], max: number, self?: RecentSelf): RecentLine<T>[] {
  const lines: RecentLine<T>[] = [];
  for (const row of rows) {
    const summary = readableSummary(row.summary ?? "", self);
    const last = lines[lines.length - 1];
    if (last && last.summary === summary && (last.row.userName ?? "") === (row.userName ?? "")) last.times += 1;
    else lines.push({ row, summary, times: 1 });
  }
  return lines.slice(0, max);
}
