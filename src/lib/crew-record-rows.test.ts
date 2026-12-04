import { describe, expect, it } from "vitest";

import { buildAvailabilityBlockActions, buildCrewRecordCallActions } from "@/lib/row-actions/crew-record";
import { buildClientJobActions, buildCopyNumbersBulk, buildClientMoneyActions, buildSupplierOrderRowActions } from "@/lib/row-actions/people-record";
import {
  blockDays,
  blocksFooter,
  callIsUpcoming,
  callRowOf,
  callState,
  callsFooter,
  entriesFooter,
  entryRowOf,
  entryWords,
  hoursText,
  utcRange,
  type MemberEntrySource,
} from "./crew-record-rows";

const keys = (m: { items: { key: string }[] }) => m.items.map((i) => i.key);

describe("crew record rows", () => {
  it("words a call Confirmed / Unconfirmed / Declined / Worked", () => {
    expect(callState("CONFIRMED").label).toBe("Confirmed");
    expect(callState("PENDING").label).toBe("Unconfirmed");
    expect(callState("OFFERED").label).toBe("Unconfirmed");
    expect(callState("DECLINED").label).toBe("Declined");
    expect(callState("COMPLETED").label).toBe("Worked");
  });

  it("splits Upcoming and Past by the end date of the call", () => {
    const today = Date.UTC(2026, 10, 11);
    expect(callIsUpcoming({ status: "CONFIRMED", startDate: "2026-11-11T00:00:00Z", endDate: "2026-11-11T00:00:00Z" }, today)).toBe(true);
    expect(callIsUpcoming({ status: "CONFIRMED", startDate: "2026-11-01T00:00:00Z", endDate: "2026-11-02T00:00:00Z" }, today)).toBe(false);
    // The prototype splits on the date alone: a declined call still ahead is Upcoming (shown dim), not Past.
    expect(callIsUpcoming({ status: "DECLINED", startDate: "2027-01-01T00:00:00Z", endDate: null }, today)).toBe(true);
    expect(callIsUpcoming({ status: "PENDING", startDate: null, endDate: null }, today)).toBe(true);
  });

  it("sums planned hours in the footer and never counts a blank as zero", () => {
    expect(callsFooter([{ estimatedHours: 8 }, { estimatedHours: 10 }])).toBe("2 calls · 18 h");
    expect(callsFooter([{ estimatedHours: null }])).toBe("1 call");
    expect(hoursText(6.5)).toBe("6.5 h");
  });

  it("builds a call row with its job number, role, dates and state", () => {
    const row = callRowOf(
      { id: "a1", status: "OFFERED", startDate: "2026-11-11T00:00:00Z", endDate: "2026-11-12T00:00:00Z", startTime: "06:30", endTime: "14:00", estimatedHours: 7.5, project: { id: "p1", name: "Hilton gala", projectNumber: "#2341" }, crewRole: { name: "Bump in" } },
      0,
      undefined,
    );
    expect(row.title).toBe("#2341 · Bump in · Hilton gala");
    expect(row.status?.label).toBe("Unconfirmed");
    expect(row.value).toBe("7.5 h");
    expect(row.meta?.[1]).toBe("06:30–14:00");
  });

  it("derives timesheet words and a footer with pending hours; Queried is the UI word for DISPUTED", () => {
    expect(entryWords("SUBMITTED")).toEqual(["pending"]);
    expect(entryWords("DRAFT")).toEqual(["pending"]);
    expect(entryWords("APPROVED")).toEqual(["approved"]);
    expect(entryWords("DISPUTED")).toEqual(["queried"]);
    const e = (over: Partial<MemberEntrySource>): MemberEntrySource => ({ id: "e", date: "2026-11-07T00:00:00Z", startTime: "08:00", endTime: "16:00", breakMinutes: 30, totalHours: 7.5, status: "APPROVED", description: null, queryReason: null, assignment: null, ...over });
    expect(entriesFooter([e({}), e({ status: "SUBMITTED", totalHours: 6 })])).toBe("2 entries · 13.5 h · 6 h pending");
    const row = entryRowOf(e({ status: "DISPUTED", queryReason: "Break looks long" }), undefined);
    expect(row.status?.label).toBe("Queried");
    expect(row.meta).toContain("Queried: Break looks long");
    expect(row.meta).toContain("30m break");
  });

  it("counts a block's calendar days and says what unavailable blocks do", () => {
    expect(blockDays({ startDate: "2026-12-01T00:00:00Z", endDate: "2026-12-05T00:00:00Z" })).toBe(5);
    expect(blockDays({ startDate: "2026-12-01T00:00:00Z", endDate: "2026-12-01T00:00:00Z" })).toBe(1);
    expect(blocksFooter([{ type: "UNAVAILABLE" }], "Sam")).toBe("1 block · unavailable blocks hide Sam from the planner");
    expect(utcRange("2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z")).toBe(utcRange("2026-12-01T00:00:00Z", null));
  });
});

describe("crew record menus", () => {
  const all = { onOffer: () => {}, onConfirm: () => {}, onOpenJob: () => {}, onCancel: () => {}, onRemove: () => {} };

  it("offers a call only the verbs its status allows, from the planner's one table, with Remove red and last", () => {
    expect(keys(buildCrewRecordCallActions({ status: "PENDING", title: "#1" }, all))).toEqual(["offer", "job", "cancel", "remove"]);
    expect(keys(buildCrewRecordCallActions({ status: "ACCEPTED", title: "#1" }, all))).toContain("confirm");
    const confirmed = buildCrewRecordCallActions({ status: "CONFIRMED", title: "#1" }, all);
    expect(keys(confirmed)).not.toContain("offer");
    expect(confirmed.items.at(-1)?.key).toBe("remove");
    expect(confirmed.items.at(-1)?.confirm).toBeTruthy();
  });

  it("Offer and Cancel confirm (they email the crew); a missing handler leaves the verb absent, never disabled", () => {
    const m = buildCrewRecordCallActions({ status: "OFFERED", title: "#1" }, all);
    expect(m.items.find((i) => i.key === "offer")?.confirm).toBeTruthy();
    expect(m.items.find((i) => i.key === "cancel")?.confirm).toBeTruthy();
    expect(keys(buildCrewRecordCallActions({ status: "OFFERED", title: "#1" }, { onOpenJob: () => {} }))).toEqual(["job"]);
  });

  it("an availability block has Remove… with a confirm, or no menu at all without permission", () => {
    const m = buildAvailabilityBlockActions({ title: "1 Dec" }, { onRemove: () => {} });
    expect(m.items).toHaveLength(1);
    expect(m.items[0].danger).toBe(true);
    expect(m.items[0].confirm).toBeTruthy();
    expect(buildAvailabilityBlockActions({ title: "1 Dec" }, {}).items).toHaveLength(0);
  });
});

describe("client and supplier record menus", () => {
  it("a client job row: Open, Equipment, Finance (only with the finance line), Copy job number", () => {
    const base = { onOpen: () => {}, onOpenEquipment: () => {}, onCopyNumber: () => {} };
    expect(keys(buildClientJobActions({ ...base, onOpenFinance: () => {} }))).toEqual(["open", "equipment", "finance", "copy"]);
    expect(keys(buildClientJobActions(base))).toEqual(["open", "equipment", "copy"]);
  });

  it("a money row offers the PDF only when a stored copy exists", () => {
    expect(keys(buildClientMoneyActions({ onOpenFinance: () => {}, onCopyNumber: () => {} }))).toEqual(["finance", "copy"]);
    expect(keys(buildClientMoneyActions({ onOpenFinance: () => {}, onOpenPdf: () => {}, onCopyNumber: () => {} }))).toEqual(["finance", "pdf", "copy"]);
  });

  it("a supplier order row: Open, Edit order… (update only), Copy order number", () => {
    expect(keys(buildSupplierOrderRowActions({ onOpen: () => {}, onCopyNumber: () => {} }))).toEqual(["open", "copy"]);
    expect(keys(buildSupplierOrderRowActions({ onOpen: () => {}, onEdit: () => {}, onCopyNumber: () => {} }))).toEqual(["open", "edit", "copy"]);
  });

  it("the bulk Copy verb carries the count", () => {
    const [copy] = buildCopyNumbersBulk(() => {});
    expect(copy.label(3)).toBe("Copy 3 numbers");
    expect(copy.label(1)).toBe("Copy 1 number");
  });
});
