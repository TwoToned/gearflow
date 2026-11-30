import { describe, expect, it, vi } from "vitest";

import { buildSubHireOrderActions } from "./sub-hire-order";

const onSetStatus = vi.fn();
const ctx = { onOpen: vi.fn(), onSetStatus } as never;
const menu = (status: string) => buildSubHireOrderActions({ orderNumber: "SH-1", status }, ctx).items;

describe("sub-hire order row menu", () => {
  it("offers Mark on hire only on a confirmed order, from the one transition table", () => {
    expect(menu("CONFIRMED").map((i) => i.key)).toContain("also-status");
    for (const s of ["DRAFT", "ON_HIRE", "RETURNED", "CANCELLED"]) expect(menu(s).map((i) => i.key)).not.toContain("also-status");
    menu("CONFIRMED").find((i) => i.key === "also-status")!.onSelect();
    expect(onSetStatus).toHaveBeenCalledWith("ON_HIRE");
  });
});
