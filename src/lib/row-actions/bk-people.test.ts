import { describe, expect, it } from "vitest";

import { buildCrewCallActions } from "@/lib/row-actions/crew-call";
import { buildAvailabilityBlockActions } from "@/lib/row-actions/crew-record";
import { buildSupplierOrderRowActions } from "@/lib/row-actions/people-record";

const keys = (m: { items: { key: string }[] }) => m.items.map((i) => i.key);
const noop = () => {};

describe("BK-P row menus", () => {
  it("a call offers Mark unconfirmed only while CONFIRMED (the ONE verb table), and only with the handler", () => {
    const ctx = { onUnconfirm: noop, onConfirm: noop, onOffer: noop, onCancel: noop };
    expect(keys(buildCrewCallActions({ status: "CONFIRMED", title: "x" }, ctx))).toEqual(["unconfirm", "cancel"]);
    for (const status of ["PENDING", "OFFERED", "ACCEPTED", "DECLINED", "CANCELLED"]) {
      expect(keys(buildCrewCallActions({ status, title: "x" }, ctx))).not.toContain("unconfirm");
    }
    expect(keys(buildCrewCallActions({ status: "CONFIRMED", title: "x" }, { onCancel: noop }))).toEqual(["cancel"]);
  });

  it("an availability block: Edit… then Remove… (red, confirmed, last); each absent without its handler", () => {
    const both = buildAvailabilityBlockActions({ title: "1 Dec" }, { onEdit: noop, onRemove: noop });
    expect(keys(both)).toEqual(["edit", "remove"]);
    expect(both.items[1]).toMatchObject({ danger: true, confirm: expect.anything() });
    expect(keys(buildAvailabilityBlockActions({ title: "x" }, {}))).toEqual([]);
    expect(keys(buildAvailabilityBlockActions({ title: "x" }, { onEdit: noop }))).toEqual(["edit"]);
  });

  it("a supplier order row: Extend hire… / Mark returned… / Duplicate order appear only when their handlers do", () => {
    const base = { onOpen: noop, onCopyNumber: noop };
    expect(keys(buildSupplierOrderRowActions(base))).toEqual(["open", "copy"]);
    expect(keys(buildSupplierOrderRowActions({ ...base, onEdit: noop, onExtendHire: noop, onMarkReturned: noop, onDuplicate: noop }))).toEqual(["open", "edit", "extend", "return", "duplicate", "copy"]);
    expect(keys(buildSupplierOrderRowActions({ ...base, onDuplicate: noop }))).toEqual(["open", "duplicate", "copy"]);
  });
});
