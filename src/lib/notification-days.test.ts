import { describe, it, expect } from "vitest";
import { groupNoticesByDay } from "./notification-days";

const at = (iso: string) => new Date(iso).getTime();
const word = (ms: number) => `D${new Date(ms).getDate()}`;

describe("groupNoticesByDay", () => {
  const now = at("2026-11-09T09:00:00");

  it("opens a block per local day, newest first, calling today and yesterday by name", () => {
    const items = [{ at: at("2026-11-09T08:30:00") }, { at: at("2026-11-09T00:10:00") }, { at: at("2026-11-08T23:50:00") }, { at: at("2026-11-07T12:00:00") }];
    const days = groupNoticesByDay(items, now, word);
    expect(days.map((d) => d.label)).toEqual(["Today", "Yesterday", "D7"]);
    expect(days.map((d) => d.items.length)).toEqual([2, 1, 1]);
  });

  it("splits on local midnight, not on 24 hours back", () => {
    const days = groupNoticesByDay([{ at: at("2026-11-09T00:01:00") }, { at: at("2026-11-08T23:59:00") }], at("2026-11-09T00:30:00"), word);
    expect(days.map((d) => d.label)).toEqual(["Today", "Yesterday"]);
  });

  it("is empty for no notices", () => {
    expect(groupNoticesByDay([], now, word)).toEqual([]);
  });
});
