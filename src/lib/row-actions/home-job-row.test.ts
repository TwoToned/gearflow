import { describe, expect, it, vi } from "vitest";
import { buildHomeJobRowActions } from "@/lib/row-actions/home-job-row";

const keys = (ctx: Parameters<typeof buildHomeJobRowActions>[0]) => buildHomeJobRowActions(ctx).items.map((i) => i.key);
const fn = vi.fn();

describe("buildHomeJobRowActions", () => {
  it("floor row: Open on the floor, Open job, Copy link", () => {
    expect(keys({ kind: "floor", onOpenFloor: fn, onOpenJob: fn, copyLink: fn })).toEqual(["open-floor", "open-job", "copy-link"]);
  });
  it("floor row without warehouse read has no floor item (absent, not disabled)", () => {
    expect(keys({ kind: "floor", onOpenJob: fn, copyLink: fn })).toEqual(["open-job", "copy-link"]);
  });
  it("upcoming row: Open job, Jobs · Booked, Copy link", () => {
    expect(keys({ kind: "upcoming", onOpenJob: fn, onOpenBooked: fn, copyLink: fn })).toEqual(["open-job", "open-booked", "copy-link"]);
  });
});
