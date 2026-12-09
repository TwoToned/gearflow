// @vitest-environment node
import { describe, test, expect } from "vitest";
import {
  buildReadinessChecks,
  readinessWindowLabel,
  summariseReadiness,
  type BuildChecksInput,
  type ReadinessCheckId,
} from "@/lib/project-readiness-checks";

function input(over: Partial<BuildChecksInput> = {}): BuildChecksInput {
  return {
    hasWindow: true,
    windowLabel: "12 – 16 Aug",
    gear: { hard: [], pencilled: [] },
    crew: { unconfirmedCount: 0, activeCount: 0, servicesMissingCrew: [], crewShortfall: 0, unconfirmedServices: [], activeServiceCount: 0 },
    pricing: { unpriced: [], unpricedCount: 0 },
    conflicts: [],
    packing: { totalCount: 0, notPlannedCount: 0 },
    blockingCount: 0,
    ...over,
  };
}

const byId = (checks: ReturnType<typeof buildReadinessChecks>, id: ReadinessCheckId) =>
  checks.find((c) => c.id === id)!;

describe("gear check", () => {
  test("a hard shortage blocks and names the models", () => {
    const c = byId(
      buildReadinessChecks(input({ gear: { hard: [{ modelName: "Shure ULXD4Q", qty: 2 }], pencilled: [] } })),
      "gear",
    );
    expect(c.severity).toBe("blocking");
    expect(c.detail).toContain("Shure ULXD4Q ×2");
    expect(c.detail).toContain("12 – 16 Aug");
  });

  test("pencilled demand warns in the conditional, never the indicative", () => {
    const c = byId(
      buildReadinessChecks(input({ gear: { hard: [], pencilled: [{ modelName: "Maverick", qty: 1 }] } })),
      "gear",
    );
    expect(c.severity).toBe("warning");
    expect(c.title).toBe("Gear would be short if you confirm");
  });

  test("a hard shortage outranks a pencilled one", () => {
    const c = byId(
      buildReadinessChecks(
        input({ gear: { hard: [{ modelName: "A", qty: 1 }], pencilled: [{ modelName: "B", qty: 5 }] } }),
      ),
      "gear",
    );
    expect(c.severity).toBe("blocking");
  });

  test("a dateless project reports unknown, never a clean pass", () => {
    const c = byId(buildReadinessChecks(input({ hasWindow: false, windowLabel: undefined })), "gear");
    expect(c.severity).toBe("unknown");
    expect(c.severity).not.toBe("pass");
  });

  test("long model lists are capped with an honest remainder", () => {
    const hard = [1, 2, 3, 4, 5].map((n) => ({ modelName: "M" + n, qty: n }));
    const c = byId(buildReadinessChecks(input({ gear: { hard, pencilled: [] } })), "gear");
    expect(c.detail).toContain("+2 more");
  });
});

describe("conflicts check", () => {
  const conflict = { assetTag: "MIX-004", modelName: "SQ-7", conflictingProject: { projectNumber: "P-2044" } };

  test("blocks and names the other project", () => {
    const c = byId(buildReadinessChecks(input({ conflicts: [conflict] })), "conflicts");
    expect(c.severity).toBe("blocking");
    expect(c.detail).toContain("P-2044");
    expect(c.title).toBe("1 asset double-booked");
  });

  test("passes when clean", () => {
    expect(byId(buildReadinessChecks(input()), "conflicts").severity).toBe("pass");
  });

  test("an unanswered one-shot detection is not checked, never a pass (UX Phase 7)", () => {
    const c = byId(buildReadinessChecks(input({ conflicts: null })), "conflicts");
    expect(c.severity).toBe("unknown");
    expect(c.fix).toEqual({ kind: "tab", tab: "equipment" });
  });

  test("a dateless job can't be checked for double-booking; the fix is the dates", () => {
    const c = byId(buildReadinessChecks(input({ hasWindow: false, conflicts: [] })), "conflicts");
    expect(c.severity).toBe("unknown");
    expect(c.fix).toEqual({ kind: "edit" });
  });

  test("a conflict links to Equipment, where the swap is", () => {
    expect(byId(buildReadinessChecks(input({ conflicts: [conflict] })), "conflicts").fix).toEqual({ kind: "tab", tab: "equipment" });
  });
});

describe("blocking discussions check (UX Phase 7)", () => {
  test("an open blocking discussion holds prep and opens the discussion", () => {
    const c = byId(buildReadinessChecks(input({ blockingCount: 2 })), "discussions");
    expect(c).toMatchObject({ severity: "blocking", title: "2 blocking discussions hold prep", fix: { kind: "discussion" } });
    expect(byId(buildReadinessChecks(input({ blockingCount: 1 })), "discussions").title).toBe("1 blocking discussion holds prep");
  });

  test("none open passes; a count still loading is unknown, never dropped", () => {
    expect(byId(buildReadinessChecks(input({ blockingCount: 0 })), "discussions").severity).toBe("pass");
    expect(byId(buildReadinessChecks(input({ blockingCount: null })), "discussions").severity).toBe("unknown");
    expect(summariseReadiness(buildReadinessChecks(input({ blockingCount: null }))).allClear).toBe(false);
  });

  test("from Out onward it no longer says it holds prep", () => {
    const c = byId(buildReadinessChecks(input({ blockingCount: 1, status: "CHECKED_OUT" })), "discussions");
    expect(c.title).toBe("1 blocking discussion open");
    expect(c.detail).toBe("Any further send-out is held until it is resolved.");
    expect(byId(buildReadinessChecks(input({ blockingCount: 1, status: "PREPPING" })), "discussions").title).toBe("1 blocking discussion holds prep");
  });
});

describe("gear still out (a job that claims its gear is back)", () => {
  const find = (gearOut: { lines: number; truncated: boolean } | null | undefined) =>
    buildReadinessChecks(input({ gearOut })).find((c) => c.id === "gearOut");
  test("absent before the job claims the gear is back (null) and on an older shape (undefined)", () => {
    expect(find(null)).toBeUndefined();
    expect(find(undefined)).toBeUndefined();
  });
  test("everything back passes; lines out warn and link to the warehouse page", () => {
    expect(find({ lines: 0, truncated: false })?.severity).toBe("pass");
    expect(find({ lines: 57, truncated: false })).toMatchObject({ severity: "warning", title: "57 lines still out", fix: { kind: "warehouse" } });
    expect(find({ lines: 3, truncated: true })?.title).toBe("3+ lines still out");
  });
});

describe("incidents check (UX Phase 7)", () => {
  test("open incidents warn and link to the warehouse page", () => {
    const c = byId(buildReadinessChecks(input({ incidents: { openCount: 1, truncated: false } })), "incidents");
    expect(c).toMatchObject({ severity: "warning", title: "1 open incident on this job's gear", fix: { kind: "warehouse" } });
  });

  test("a truncated count says it is a floor", () => {
    const c = byId(buildReadinessChecks(input({ incidents: { openCount: 200, truncated: true } })), "incidents");
    expect(c.title).toBe("200+ open incidents on this job's gear");
  });

  test("zero open in a truncated scan is not checked, never '0+' and never a pass", () => {
    const c = byId(buildReadinessChecks(input({ incidents: { openCount: 0, truncated: true } })), "incidents");
    expect(c.severity).toBe("unknown");
    expect(c.title).toBe("Open incidents not fully checked");
    expect(c.title).not.toContain("0+");
  });

  test("none passes", () => {
    expect(byId(buildReadinessChecks(input({ incidents: { openCount: 0, truncated: false } })), "incidents").severity).toBe("pass");
  });
});

describe("crew check", () => {
  test("warns on unconfirmed crew", () => {
    const c = byId(
      buildReadinessChecks(input({ crew: { unconfirmedCount: 3, activeCount: 11, servicesMissingCrew: [], crewShortfall: 0, unconfirmedServices: [], activeServiceCount: 0 } })),
      "crew",
    );
    expect(c.severity).toBe("warning");
    expect(c.title).toBe("3 of 11 crew unconfirmed");
  });

  test("an empty roster drops the row entirely — nothing to chase, nothing to show", () => {
    const checks = buildReadinessChecks(input());
    expect(checks.some((c) => c.id === "crew")).toBe(false);
  });

  test("a full confirmed roster says so", () => {
    const c = byId(
      buildReadinessChecks(input({ crew: { unconfirmedCount: 0, activeCount: 6, servicesMissingCrew: [], crewShortfall: 0, unconfirmedServices: [], activeServiceCount: 0 } })),
      "crew",
    );
    expect(c.title).toBe("All crew confirmed");
  });
});

describe("services check", () => {
  test("flags services still PLANNED as not confirmed", () => {
    const c = byId(
      buildReadinessChecks(
        input({
          crew: {
            unconfirmedCount: 0,
            activeCount: 0,
            servicesMissingCrew: [],
            crewShortfall: 0,
            unconfirmedServices: [{ title: "Bump-in" }, { title: "Bump-out" }],
            activeServiceCount: 3,
          },
        }),
      ),
      "services",
    );
    expect(c.severity).toBe("warning");
    expect(c.title).toBe("2 of 3 services not confirmed");
    expect(c.detail).toContain("Bump-in");
  });

  test("flags an understaffed service even when every service is confirmed", () => {
    const c = byId(
      buildReadinessChecks(
        input({
          crew: {
            unconfirmedCount: 0,
            activeCount: 2,
            servicesMissingCrew: [{ title: "Bump-in", shortfall: 2 }],
            crewShortfall: 2,
            unconfirmedServices: [],
            activeServiceCount: 1,
          },
        }),
      ),
      "services",
    );
    expect(c.severity).toBe("warning");
    expect(c.title).toBe("1 service short of crew");
    expect(c.detail).toContain("2 people");
  });

  test("B1: a run short on some days names them (`Show run: Tue, Wed short`)", () => {
    const MON = Date.UTC(2026, 10, 16), DAY = 86_400_000;
    const c = byId(
      buildReadinessChecks(
        input({
          crew: {
            unconfirmedCount: 1,
            activeCount: 1,
            servicesMissingCrew: [{ title: "Show run", shortfall: 1, date: MON, endDate: MON + 2 * DAY, shortDays: [{ day: MON + DAY }, { day: MON + 2 * DAY }] }],
            crewShortfall: 1,
            unconfirmedServices: [],
            activeServiceCount: 1,
          },
        }),
      ),
      "services",
    );
    expect(c.severity).toBe("warning");
    expect(c.detail).toContain("Show run: Tue, Wed short");
  });

  test("reports both problems on one row when a service is unconfirmed AND short", () => {
    const c = byId(
      buildReadinessChecks(
        input({
          crew: {
            unconfirmedCount: 0,
            activeCount: 1,
            servicesMissingCrew: [{ title: "FOH", shortfall: 1 }],
            crewShortfall: 1,
            unconfirmedServices: [{ title: "FOH" }],
            activeServiceCount: 2,
          },
        }),
      ),
      "services",
    );
    expect(c.detail).toContain("FOH");
    expect(c.detail).not.toContain("not confirmed");
    expect(c.detail).toContain("short 1 person");
  });

  test("a one-day window reads `on 12 Dec 2026`, a longer one is a range", () => {
    expect(readinessWindowLabel("12 Dec 2026", "12 Dec 2026")).toBe("on 12 Dec 2026");
    expect(readinessWindowLabel("12 Dec 2026", "14 Dec 2026")).toBe("12 Dec 2026 – 14 Dec 2026");
  });

  test("no services at all drops the row entirely — nothing scheduled, nothing to show", () => {
    const checks = buildReadinessChecks(input());
    expect(checks.some((c) => c.id === "services")).toBe(false);
  });

  test("confirmed and staffed says so", () => {
    const c = byId(
      buildReadinessChecks(
        input({
          crew: {
            unconfirmedCount: 0,
            activeCount: 4,
            servicesMissingCrew: [],
            crewShortfall: 0,
            unconfirmedServices: [],
            activeServiceCount: 2,
          },
        }),
      ),
      "services",
    );
    expect(c.severity).toBe("pass");
    expect(c.title).toBe("All services confirmed and staffed");
  });

  test("a CANCELLED service is settled-no — never flagged, never counted", () => {
    // The lib drops CANCELLED before this point, so `activeServiceCount` is
    // 0 and the row doesn't render at all — this pins the contract the lib
    // relies on.
    const checks = buildReadinessChecks(
      input({
        crew: {
          unconfirmedCount: 0,
          activeCount: 0,
          servicesMissingCrew: [],
          crewShortfall: 0,
          unconfirmedServices: [],
          activeServiceCount: 0,
        },
      }),
    );
    expect(checks.some((c) => c.id === "services")).toBe(false);
  });
});

describe("pricing check", () => {
  test("unpriced lines warn and are named", () => {
    const c = byId(
      buildReadinessChecks(input({ pricing: { unpriced: [{ label: "Truss bracket" }], unpricedCount: 1 } })),
      "pricing",
    );
    expect(c.severity).toBe("warning");
    expect(c.detail).toContain("Truss bracket");
  });

  test("passes on a clean project", () => {
    const checks = buildReadinessChecks(input());
    expect(byId(checks, "pricing").severity).toBe("pass");
  });
});

describe("packing check (#1296 build plan phase 4)", () => {
  test("dropped entirely when there's nothing plannable — no permanent row for a fact that was never true", () => {
    const checks = buildReadinessChecks(input({ packing: { totalCount: 0, notPlannedCount: 0 } }));
    expect(checks.some((c) => c.id === "packing")).toBe(false);
  });

  test("warns (never blocks — Q8: unpacked gear is a legitimate Loose section, not a violation) when some lines aren't planned", () => {
    const c = byId(
      buildReadinessChecks(input({ packing: { totalCount: 5, notPlannedCount: 2 } })),
      "packing",
    );
    expect(c.severity).toBe("warning");
    expect(c.title).toBe("2 of 5 lines have no case yet");
    const one = byId(buildReadinessChecks(input({ packing: { totalCount: 4, notPlannedCount: 1 } })), "packing");
    expect(one.title).toBe("1 of 4 lines has no case yet");
    expect(c.detail).toBe("Plan them on the Packing tab before the warehouse starts prepping.");
    expect(c.actionLabel).toBe("Open Packing");
    const none = byId(buildReadinessChecks(input({ packing: { totalCount: 6, notPlannedCount: 6 } })), "packing");
    expect(none.title).toBe("No line has a case yet");
  });

  test("passes once every plannable line has a container", () => {
    const c = byId(
      buildReadinessChecks(input({ packing: { totalCount: 3, notPlannedCount: 0 } })),
      "packing",
    );
    expect(c.severity).toBe("pass");
  });
});

describe("ordering and summary", () => {
  test("order is stable regardless of severity so rows don't reshuffle", () => {
    // Default crew/services are both empty, so those two rows drop out —
    // only gear, conflicts, discussions and pricing survive on a clean, crewless project.
    const clean = buildReadinessChecks(input()).map((c) => c.id);
    const messy = buildReadinessChecks(
      input({ conflicts: [{ assetTag: "A", modelName: "M", conflictingProject: { projectNumber: "P-1" } }] }),
    ).map((c) => c.id);
    expect(clean).toEqual(["gear", "conflicts", "discussions", "pricing"]);
    expect(messy).toEqual(clean);
  });

  test("services and crew rejoin the (still fixed) order once they're relevant", () => {
    const checks = buildReadinessChecks(
      input({
        crew: {
          unconfirmedCount: 0,
          activeCount: 4,
          servicesMissingCrew: [],
          crewShortfall: 0,
          unconfirmedServices: [],
          activeServiceCount: 2,
        },
      }),
    ).map((c) => c.id);
    expect(checks).toEqual(["gear", "conflicts", "discussions", "services", "crew", "pricing"]);
  });

  test("all-clear only when every applicable check actually ran and passed", () => {
    expect(summariseReadiness(buildReadinessChecks(input())).allClear).toBe(true);
  });

  test("an unknown check never collapses into all-clear", () => {
    // Dateless: neither gear nor double-booking can be checked.
    const s = summariseReadiness(buildReadinessChecks(input({ hasWindow: false })));
    expect(s.unknown).toBe(2);
    expect(s.allClear).toBe(false);
  });

  test("counts blocking and warning separately", () => {
    const s = summariseReadiness(
      buildReadinessChecks(
        input({
          gear: { hard: [{ modelName: "A", qty: 1 }], pencilled: [] },
          conflicts: [{ assetTag: "A", modelName: "M", conflictingProject: { projectNumber: "P-1" } }],
          pricing: { unpriced: [{ label: "Truss bracket" }], unpricedCount: 1 },
        }),
      ),
    );
    expect(s.blocking).toBe(2);
    expect(s.warning).toBe(1);
    expect(s.allClear).toBe(false);
  });
});

describe("overdue tasks check (UX Phase 10)", () => {
  test("overdue tasks warn (never block) and link to the Tasks & notes tab", () => {
    const c = byId(buildReadinessChecks(input({ tasks: { overdueCount: 2, truncated: false } })), "tasks");
    expect(c.severity).toBe("warning");
    expect(c.title).toBe("2 overdue tasks");
    expect(c.fix).toEqual({ kind: "tab", tab: "tasks" });
  });

  test("none overdue passes; a truncated scan with none is unknown, never a pass", () => {
    expect(byId(buildReadinessChecks(input({ tasks: { overdueCount: 0, truncated: false } })), "tasks").severity).toBe("pass");
    expect(byId(buildReadinessChecks(input({ tasks: { overdueCount: 0, truncated: true } })), "tasks").severity).toBe("unknown");
  });

  test("no clock yet is unknown; an older response shape drops the row", () => {
    expect(byId(buildReadinessChecks(input({ tasks: null })), "tasks").severity).toBe("unknown");
    expect(buildReadinessChecks(input({})).some((c) => c.id === "tasks")).toBe(false);
  });
});

describe("paperwork check (owner decision 2026-12-02)", () => {
  const row = (paperwork: BuildChecksInput["paperwork"]) => buildReadinessChecks(input({ paperwork })).find((c) => c.id === "paperwork");

  test("every required category on file passes, in words", () => {
    const c = row({ required: ["RISK_ASSESSMENT", "CONTRACT"], onFile: ["RISK_ASSESSMENT", "CONTRACT"], truncated: false })!;
    expect(c.severity).toBe("pass");
    expect(c.title).toBe("Risk assessment and Contract · PO on file");
  });

  test("a missing category warns (never blocks), names what is missing and links to Files", () => {
    const c = row({ required: ["RISK_ASSESSMENT", "SITE_MAP", "CONTRACT"], onFile: ["CONTRACT"], truncated: false })!;
    expect(c.severity).toBe("warning");
    expect(c.title).toBe("Missing: Risk assessment and Site map");
    expect(c.fix).toEqual({ kind: "files" });
  });

  test("a scan cut short with something missing is unknown, never a pass or a warning", () => {
    expect(row({ required: ["CAD"], onFile: [], truncated: true })!.severity).toBe("unknown");
    expect(row({ required: ["CAD"], onFile: ["CAD"], truncated: true })!.severity).toBe("pass");
  });

  test("not read yet is unknown; no requirement or an older response shape drops the row", () => {
    expect(row(null)!.severity).toBe("unknown");
    expect(row({ required: [], onFile: [], truncated: false })).toBeUndefined();
    expect(row(undefined)).toBeUndefined();
  });

  test("an unknown paperwork row is never an all-clear", () => {
    expect(summariseReadiness(buildReadinessChecks(input({ paperwork: null }))).allClear).toBe(false);
  });
});
