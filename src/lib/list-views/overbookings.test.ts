// @vitest-environment node
import { describe, expect, it } from "vitest";
import { defaultListState } from "@/lib/list-url-state";
import {
  OVERBOOKINGS_SPEC,
  daysForSegment,
  filterByJob,
  filterByKind,
  flattenBoard,
  jobOptions,
  overbookingSegments,
  overbookingsCsv,
  pageRows,
  rowsForState,
  segFromDays,
  shortModelsOf,
  sortRows,
  subHireText,
  uncoveredGearRows,
} from "./overbookings";

const DAY = 86_400_000;
const proj = (n: number) => ({ id: `p${n}`, name: `Job ${n}`, projectNumber: `PRJ-${n}` });
const BOARD = {
  range: { start: 0, end: 30 * DAY },
  gearHard: [{ modelId: "m1", modelName: "SM58", qty: 2, spanStart: 5 * DAY, spanEnd: 6 * DAY, projects: [proj(1)] }],
  gearPencilled: [{ modelId: "m2", modelName: "Hazer", qty: 1, spanStart: 2 * DAY, spanEnd: 2 * DAY, projects: [proj(2)] }],
  saleStockToProcure: [{ modelId: "m3", modelName: "Tape", shortfallQty: 4, contributingSaleLines: [{ lineItemId: "l", projectId: "p1", projectName: "Job 1", projectNumber: "PRJ-1", quantity: 4 }] }],
  servicesMissingCrew: [{ serviceId: "s1", projectId: "p1", projectName: "Job 1", projectNumber: "PRJ-1", title: "Run", date: 3 * DAY, endDate: 3 * DAY, crewCountRequired: 2, assignedCount: 1, shortfall: 1, shortDays: [] }],
  unconfirmedCrew: [{ assignmentId: "a1", crewMemberId: "c1", projectId: "p2", projectName: "Job 2", projectNumber: "PRJ-2", startDate: 9 * DAY, status: "OFFERED" }],
  crewDoubleBookings: [{ crewMemberId: "c2", severity: "soft" as const, label: "Sam", a: { assignmentId: "x", projectId: "p1", projectName: "Job 1", projectNumber: "PRJ-1", startDate: 4 * DAY, endDate: 5 * DAY }, b: { assignmentId: "y", projectId: "p2", projectName: "Job 2", projectNumber: "PRJ-2", startDate: 4 * DAY, endDate: 5 * DAY } }],
};

describe("flattenBoard", () => {
  it("every board section is a row of the one list, with the board's own figures", () => {
    const rows = flattenBoard(BOARD);
    expect(rows.map((r) => r.id)).toEqual(["gear:hard:m1", "gear:soft:m2", "sale:m3", "svc:s1", "asg:a1", "dbl:c2:0"]);
    expect(rows.find((r) => r.id === "gear:hard:m1")).toMatchObject({ group: "overbooked", severity: "hard", shortText: "2 short", href: "/projects/p1" });
    expect(rows.find((r) => r.id === "sale:m3")).toMatchObject({ group: "sale", shortText: "4 to procure", href: "/assets/models/m3" });
    expect(rows.find((r) => r.id === "svc:s1")).toMatchObject({ group: "crew", shortText: "1/2", severity: "hard" });
    // Crew words, never the raw enum or severity key.
    expect(rows.find((r) => r.id.startsWith("dbl:"))?.shortText).toBe("On two jobs");
    expect(rows.find((r) => r.id === "asg:a1")?.shortText).toBe("Offered");
    expect(rows.find((r) => r.id === "dbl:c2:0")!.jobs.map((j) => j.projectNumber)).toEqual(["PRJ-1", "PRJ-2"]);

  });

  it("a crew row is titled by its person (the job is the Jobs column); without a name it keeps the job / the reason", () => {
    const named = flattenBoard({
      ...BOARD,
      unconfirmedCrew: BOARD.unconfirmedCrew.map((r) => ({ ...r, crewMemberName: "Ana Ruiz" })),
      crewDoubleBookings: BOARD.crewDoubleBookings.map((r) => ({ ...r, label: "Double-booked", crewMemberName: "Sam Lee" })),
    });
    expect(named.find((r) => r.id === "asg:a1")?.title).toBe("Ana Ruiz");
    expect(named.find((r) => r.id === "dbl:c2:0")?.title).toBe("Sam Lee · Double-booked");
    const bare = flattenBoard(BOARD);
    expect(bare.find((r) => r.id === "asg:a1")?.title).toBe("PRJ-2 Job 2");
    expect(bare.find((r) => r.id === "dbl:c2:0")?.title).toBe("Sam");
  });

  it("only a HARD gear row carries a sub-hire; pencilled, sale and crew rows never do", () => {
    const withSubHire = flattenBoard(BOARD).filter((r) => r.subHire).map((r) => r.id);
    expect(withSubHire).toEqual(["gear:hard:m1"]);
  });
});

describe("filter, sort and page", () => {
  const rows = flattenBoard(BOARD);

  it("Kind keeps the chosen groups (Crew is three sub-kinds); none chosen is all", () => {
    expect(filterByKind(rows, ["crew"]).map((r) => r.id)).toEqual(["svc:s1", "asg:a1", "dbl:c2:0"]);
    expect(filterByKind(rows, ["sale", "pencilled"]).map((r) => r.id)).toEqual(["gear:soft:m2", "sale:m3"]);
    expect(filterByKind(rows, [])).toHaveLength(6);
  });

  it("Severity puts hard before soft, When is soonest first with undated last, What is A to Z", () => {
    expect(sortRows(rows, "severity", "asc").map((r) => r.severity).join()).toBe("hard,hard,soft,soft,soft,soft");
    const when = sortRows(rows, "when", "asc").map((r) => r.id);
    expect(when[0]).toBe("gear:soft:m2");
    expect(when[when.length - 1]).toBe("sale:m3");
    expect(sortRows(rows, "what", "asc")[0].title).toBe("Hazer");
  });

  it("search matches the title, kind and the jobs' numbers and names; paging is 25 a page", () => {
    const state = { ...defaultListState(OVERBOOKINGS_SPEC), q: "PRJ-2" };
    expect(rowsForState(rows, state).map((r) => r.id).sort()).toEqual(["asg:a1", "dbl:c2:0", "gear:soft:m2"]);
    const many = Array.from({ length: 60 }, (_, i) => i);
    expect(pageRows(many, 1)).toHaveLength(25);
    expect(pageRows(many, 3)).toEqual(many.slice(50));
  });
});

describe("the window", () => {
  it("the strip words are 7, 30 and 90 days; the old ?days= link maps onto them", () => {
    expect([daysForSegment("week"), daysForSegment("month"), daysForSegment("all"), daysForSegment("junk")]).toEqual([7, 30, 90, 7]);
    expect([segFromDays("7"), segFromDays("14"), segFromDays("30"), segFromDays("60"), segFromDays("x"), segFromDays(null)]).toEqual(["week", "month", "month", "all", null, null]);
  });

  it("before the window counts arrive only the open window carries its own total", () => {
    expect(overbookingSegments("month", 6).map((s) => [s.key, s.count])).toEqual([["week", undefined], ["month", 6], ["all", undefined]]);
  });

  it("with the server's window counts every word prints its own number", () => {
    expect(overbookingSegments("month", 6, { "7": 2, "30": 6, "90": 9 }).map((s) => s.count)).toEqual([2, 6, 9]);
  });
});

describe("sub-hire cover", () => {
  const cover = [{ orderId: "o", orderNumber: "SH-1", status: "DRAFT" as const, supplierName: "Big Picture", quantity: 1 }];

  it("a covered hard row reads Requested · supplier; an uncovered one a dash; sale and crew keep their words", () => {
    expect(subHireText({ group: "overbooked", cover })).toBe("Requested · Big Picture");
    expect(subHireText({ group: "overbooked", cover: [...cover, { ...cover[0], supplierName: "Other" }] })).toBe("Requested · Big Picture +1");
    expect(subHireText({ group: "overbooked", cover: [] })).toBe("—");
    expect(subHireText({ group: "sale" })).toBe("reorder instead");
    expect(subHireText({ group: "crew" })).toBe("n/a");
  });

  it("Sub-hire n short counts only hard rows with no cover, and the dialog carries each job's own shortfall", () => {
    const board = {
      ...BOARD,
      gearHard: [
        { ...BOARD.gearHard[0], qty: 3, projects: [proj(1), proj(2)], jobShorts: [{ projectId: "p1", qty: 2 }, { projectId: "p2", qty: 1 }] },
        { modelId: "m9", modelName: "Covered", qty: 1, spanStart: DAY, spanEnd: DAY, projects: [proj(3)], jobShorts: [{ projectId: "p3", qty: 1 }], cover },
      ],
    };
    const rows = flattenBoard(board);
    const open = uncoveredGearRows(rows);
    expect(open.map((r) => r.id)).toEqual(["gear:hard:m1"]);
    const models = shortModelsOf(open);
    expect(models).toHaveLength(1);
    expect(models[0].jobs.map((j) => [j.id, j.qty])).toEqual([["p1", 2], ["p2", 1]]);
    expect(shortModelsOf(rows.filter((r) => r.id === "gear:hard:m9"))[0].jobs).toHaveLength(1);
  });

  it("a row without per-job figures offers the batch nothing", () => {
    expect(shortModelsOf(flattenBoard(BOARD).filter((r) => r.subHire))).toEqual([]);
  });
});

describe("Job filter, page menu data and export", () => {
  it("Job lists every distinct job on the board by number, and filtering keeps the rows that involve it", () => {
    const rows = flattenBoard(BOARD as never);
    expect(jobOptions(rows)).toEqual([
      { value: "p1", label: "#PRJ-1 Job 1" },
      { value: "p2", label: "#PRJ-2 Job 2" },
    ]);
    const onlyP2 = filterByJob(rows, ["p2"]);
    expect(onlyP2.every((r) => r.jobs.some((j) => j.id === "p2"))).toBe(true);
    expect(onlyP2.length).toBeLessThan(rows.length);
    expect(filterByJob(rows, undefined)).toBe(rows);
    expect(rowsForState(rows, { ...defaultListState(OVERBOOKINGS_SPEC), filters: { job: ["p2"] } }).length).toBe(onlyP2.length);
  });

  it("the CSV carries issue, kind, short, jobs, dates and the sub-hire word", () => {
    const csv = overbookingsCsv(flattenBoard(BOARD as never));
    expect(csv.split("\n")[0]).toBe("Issue,Kind,Short by,Jobs,Dates,Sub-hire");
    expect(csv).toContain("SM58,Overbooked,2 short");
  });
});
