import { describe, expect, it } from "vitest";
import { DASHBOARD_LINKS } from "@/lib/dashboard-links";
import {
  crewBookedWords,
  gearOutWords,
  homeHeadline,
  lateReason,
  lateWords,
  nextJobs,
  nextTail,
  outNowWords,
  recentReturnsWords,
  waitingOnRows,
} from "@/lib/home-words";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

describe("homeHeadline", () => {
  it("names the floor, then what is late back", () => {
    expect(homeHeadline({ jobsOut: 0, lateItems: 57 })).toBe("A quiet floor, 57 items late back");
    expect(homeHeadline({ jobsOut: 0, lateItems: 0 })).toBe("A quiet floor");
    expect(homeHeadline({ jobsOut: 1, lateItems: 1 })).toBe("1 job out, 1 item late back");
    expect(homeHeadline({ jobsOut: 3, lateItems: 200, lateTruncated: true })).toBe("3 jobs out, 200+ items late back");
  });
});

describe("Out now words", () => {
  it("the count and the line under it", () => {
    expect(outNowWords(0)).toEqual({ count: "0", noun: "jobs", sub: "Nothing is on a live job today" });
    expect(outNowWords(1)).toEqual({ count: "1", noun: "job", sub: "On a live job today" });
  });

  it("the late row is absent with nothing late; its reason names closed jobs still holding gear", () => {
    expect(lateWords(0)).toBeNull();
    expect(lateWords(57)).toEqual({ count: "57", noun: "items late back" });
    expect(lateReason(57, 1)).toBe("Their jobs have ended · 1 closed job still has gear out");
    expect(lateReason(1, 0)).toBe("Its job has ended");
    expect(lateReason(9, 3)).toBe("Their jobs have ended · 3 closed jobs still have gear out");
  });

  it("the gear line is the Assets page's row figure, absent while nothing is out", () => {
    expect(gearOutWords({ out: 52, rows: 148 })).toEqual({ figure: "52 of 148", text: "gear items are out of the building" });
    expect(gearOutWords({ out: 5, rows: 500, rowsTruncated: true })?.figure).toBe("5 of 500+");
    expect(gearOutWords({ out: 0, rows: 148 })).toBeNull();
  });
});

describe("Next", () => {
  const job = (id: string, inDays: number) => ({ id, rentalStartDate: NOW + inDays * DAY });

  it("keeps only the jobs starting inside three weeks, at most four rows, counting the rest", () => {
    const n = nextJobs([job("a", 1), job("b", 2), job("c", 3), job("d", 4), job("e", 5), job("f", 30)], NOW);
    expect(n.rows.map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
    expect(n.more).toBe(1);
    expect(n.moreIsFloor).toBe(false);
    expect(nextTail({ shown: 4, more: 1, moreIsFloor: false })).toBe("1 more in the next 3 weeks.");
  });

  it("a cut read whose every row is in the window makes the tail a floor", () => {
    const nine = Array.from({ length: 9 }, (_, i) => job(`j${i}`, i + 1));
    const n = nextJobs(nine, NOW);
    expect(n).toMatchObject({ more: 5, moreIsFloor: true });
    expect(nextTail({ shown: 4, more: 5, moreIsFloor: true })).toBe("5+ more in the next 3 weeks.");
  });

  it("says when nothing else, or nothing at all, goes out", () => {
    expect(nextTail({ shown: 1, more: 0, moreIsFloor: false })).toBe("Nothing else in the next 3 weeks.");
    expect(nextTail({ shown: 0, more: 0, moreIsFloor: false })).toBe("Nothing goes out in the next 3 weeks.");
  });
});

describe("waitingOnRows", () => {
  const all = () => true;

  it("Clients · Money · Crew, each with its own list; money facts only when sent", () => {
    const rows = waitingOnRows({ quotesSent: 1, quotedAmount: "$337.15", invoicesOverdue: 2, overdueAmount: "$1,054", crewOffers: 2, canOpen: all });
    expect(rows.map((r) => [r.label, r.count, r.noun, r.fact, r.link?.href])).toEqual([
      ["Clients", "1", "quote with a client", "$337.15 quoted", DASHBOARD_LINKS.quotesSent.href],
      ["Money", "2", "invoices overdue", "$1,054 still owed", DASHBOARD_LINKS.invoicesOverdue.href],
      ["Crew", "2", "offers with no answer", undefined, DASHBOARD_LINKS.crewOffers.href],
    ]);
    expect(rows[1].tone).toBe("warning");
  });

  it("a row with nothing waiting (or not readable) is absent; a cut read prints n+", () => {
    expect(waitingOnRows({ quotesSent: 0, invoicesOverdue: undefined, crewOffers: 0, canOpen: all })).toEqual([]);
    expect(waitingOnRows({ invoicesOverdue: 200, invoicesApprox: true, canOpen: all })[0].count).toBe("200+");
  });

  it("a row whose list the role can't open keeps its words, unlinked", () => {
    const [row] = waitingOnRows({ crewOffers: 3, canOpen: () => false });
    expect(row.noun).toBe("offers with no answer");
    expect(row.link).toBeUndefined();
  });
});

describe("footer words", () => {
  it("each is absent with nothing to say", () => {
    expect(crewBookedWords(6)).toBe("6 crew booked");
    expect(crewBookedWords(0)).toBeNull();
    expect(recentReturnsWords({ count: 9, truncated: false })).toBe("9 returns in the last 3 days");
    expect(recentReturnsWords({ count: 1000, truncated: true })).toBe("1000+ returns in the last 3 days");
    expect(recentReturnsWords({ count: 0, truncated: false })).toBeNull();
    expect(recentReturnsWords(undefined)).toBeNull();
  });
});
