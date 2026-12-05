// @vitest-environment node
import { describe, expect, test } from "vitest";
import { deriveKitState, hasNonBorrowGap, missingMembers, type KitSerializedMember } from "./kitState";

const ok = (id: string, over: Partial<NonNullable<KitSerializedMember["asset"]>> = {}): KitSerializedMember => ({
  assetId: id,
  asset: { assetTag: `T-${id}`, status: "AVAILABLE", isActive: true, ...over },
});
const borrow = (assetId = "b", over: Record<string, unknown> = {}) => ({
  assetId, assetTag: `T-${assetId}`, unitId: `u-${assetId}`, lineItemId: "l1", projectId: "p9", projectNumber: "2360", projectName: "Gala", holdStart: 1, holdEnd: 2, ...over,
});
const booking = { projectId: "p1", projectNumber: "#2341", projectName: "Gig", start: 1 };

describe("deriveKitState", () => {
  test("complete and unbooked is Available", () => {
    expect(deriveKitState({ kit: { status: "AVAILABLE" }, serialized: [ok("a")], bulk: [] })).toMatchObject({ key: "AVAILABLE", blocksBooking: false, missing: [] });
  });

  test("a LOST, retired or absent serialised member is missing; IN_MAINTENANCE is not", () => {
    const s = [ok("lost", { status: "LOST" }), ok("old", { isActive: false }), { assetId: "gone", asset: null }, ok("repair", { status: "IN_MAINTENANCE" })];
    expect(missingMembers(s, []).map((m) => [m.id, m.why])).toEqual([["lost", "lost"], ["old", "retired"], ["gone", "missing"]]);
  });

  test("a bulk member short of what the kit needs is missing (short); an absent bulk asset is missing", () => {
    const bulk = [
      { bulkAssetId: "b1", required: 4, bulkAsset: { assetTag: "XLR", totalQuantity: 3 } },
      { bulkAssetId: "b2", required: 4, bulkAsset: { assetTag: "OK", totalQuantity: 4 } },
      { bulkAssetId: "b3", required: 1, bulkAsset: null },
    ];
    expect(missingMembers([], bulk).map((m) => [m.id, m.why])).toEqual([["b1", "short"], ["b3", "missing"]]);
  });

  test("Incomplete is derived and blocks booking", () => {
    const s = deriveKitState({ kit: { status: "AVAILABLE" }, serialized: [ok("a", { status: "LOST" })], bulk: [] });
    expect(s).toMatchObject({ key: "INCOMPLETE", blocksBooking: true });
  });

  test("a missing item beats a reservation", () => {
    const s = deriveKitState({ kit: { status: "AVAILABLE" }, serialized: [ok("a", { status: "LOST" })], bulk: [], booking });
    expect(s.key).toBe("INCOMPLETE");
    expect(s.booking).toEqual(booking);
  });

  test("a booked, complete kit is Reserved and does NOT block (the dated check owns clashes)", () => {
    expect(deriveKitState({ kit: { status: "AVAILABLE" }, serialized: [ok("a")], bulk: [], booking })).toMatchObject({ key: "RESERVED", blocksBooking: false });
  });

  test("the stored physical statuses win: Out, In maintenance, Retired", () => {
    const lost = [ok("a", { status: "LOST" })];
    expect(deriveKitState({ kit: { status: "CHECKED_OUT" }, serialized: lost, bulk: [] }).key).toBe("CHECKED_OUT");
    expect(deriveKitState({ kit: { status: "IN_MAINTENANCE" }, serialized: [], bulk: [] })).toMatchObject({ key: "IN_MAINTENANCE", blocksBooking: true });
    expect(deriveKitState({ kit: { status: "AVAILABLE", isActive: false }, serialized: [], bulk: [] }).key).toBe("RETIRED");
    expect(deriveKitState({ kit: { status: "RETIRED" }, serialized: [], bulk: [] }).key).toBe("RETIRED");
  });

  test("the stored INCOMPLETE is the human-cleared 'reported missing' marker: it blocks with nothing derived missing, and with a missing member", () => {
    const legacy = deriveKitState({ kit: { status: "INCOMPLETE" }, serialized: [ok("a")], bulk: [] });
    expect(legacy).toMatchObject({ key: "INCOMPLETE", blocksBooking: true, reportedMissing: true });
    const real = deriveKitState({ kit: { status: "INCOMPLETE" }, serialized: [ok("a", { status: "LOST" })], bulk: [] });
    expect(real).toMatchObject({ key: "INCOMPLETE", reportedMissing: true });
    // Derived alone (no marker): a LOST member still blocks.
    expect(deriveKitState({ kit: { status: "AVAILABLE" }, serialized: [ok("a", { status: "LOST" })], bulk: [] })).toMatchObject({ key: "INCOMPLETE", reportedMissing: false });
  });

  test("an absent status reads Available", () => {
    expect(deriveKitState({ kit: {}, serialized: [], bulk: [] }).key).toBe("AVAILABLE");
  });

  describe("a borrowed member", () => {
    const base = { kit: { status: "AVAILABLE" }, serialized: [ok("b")], bulk: [] };

    test("makes the kit INCOMPLETE and names the borrowing job", () => {
      const s = deriveKitState({ ...base, borrowed: [borrow()] });
      expect(s.key).toBe("INCOMPLETE");
      expect(s.missing[0]).toMatchObject({ id: "b", why: "borrowed", job: { projectId: "p9", projectNumber: "2360", projectName: "Gala" } });
      expect(s.borrowed).toHaveLength(1);
    });

    test("borrow alone does not block booking", () => {
      expect(deriveKitState({ ...base, borrowed: [borrow()] }).blocksBooking).toBe(false);
    });

    test("borrow + a lost member blocks booking", () => {
      const s = deriveKitState({ ...base, serialized: [ok("b"), ok("x", { status: "LOST" })], borrowed: [borrow()] });
      expect(s.blocksBooking).toBe(true);
    });

    test("borrow + the stored marker blocks booking", () => {
      expect(deriveKitState({ ...base, kit: { status: "INCOMPLETE" }, borrowed: [borrow()] }).blocksBooking).toBe(true);
    });

    test("precedence: CHECKED_OUT still wins over a borrow", () => {
      expect(deriveKitState({ ...base, kit: { status: "CHECKED_OUT" }, borrowed: [borrow()] }).key).toBe("CHECKED_OUT");
    });

    test("hasNonBorrowGap is the one rule: false for a borrow alone, true with a lost member or the marker", () => {
      expect(hasNonBorrowGap(deriveKitState({ ...base, borrowed: [borrow()] }))).toBe(false);
      expect(hasNonBorrowGap(deriveKitState({ ...base, serialized: [ok("b"), ok("x", { status: "LOST" })], borrowed: [borrow()] }))).toBe(true);
      expect(hasNonBorrowGap(deriveKitState({ ...base, kit: { status: "INCOMPLETE" }, borrowed: [borrow()] }))).toBe(true);
    });

    test("no borrows: borrowed is []", () => {
      expect(deriveKitState({ ...base }).borrowed).toEqual([]);
    });
  });
});
