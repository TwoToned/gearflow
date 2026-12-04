/**
 * The bell's date headers (shell prototype `bellPop`): `Today`, `Yesterday`, then a short date. Pure, so the
 * day boundaries (local midnight, never 24 h back) are testable. The list stays newest-first; a header opens
 * each run of one day. `now` is the caller's (a mount-time snapshot), never read here.
 */
export interface NoticeDay<T> {
  /** The local day's start (ms), a stable key. */
  key: number;
  label: string;
  items: T[];
}

const startOfDay = (ms: number): number => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** Items (newest first) split into one block per local day. `formatDay` words every day but today and yesterday. */
export function groupNoticesByDay<T extends { at: number }>(items: readonly T[], now: number, formatDay: (ms: number) => string): NoticeDay<T>[] {
  const today = startOfDay(now);
  const yesterday = startOfDay(today - 1);
  const days: NoticeDay<T>[] = [];
  for (const item of items) {
    const key = startOfDay(item.at);
    const last = days[days.length - 1];
    if (last?.key === key) {
      last.items.push(item);
      continue;
    }
    days.push({ key, label: key === today ? "Today" : key === yesterday ? "Yesterday" : formatDay(item.at), items: [item] });
  }
  return days;
}
